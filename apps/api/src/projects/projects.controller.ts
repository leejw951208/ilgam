import {
  type Activity, type ArchivedProject, type BoardSummary, boardQuery, type Change, createProjectBody, type CreateProjectBody, cursorQuery, memberBody, type Page, type ProjectBundles, type ProjectDetail,
  type ProjectMember, type ProjectSummary, type Role, updateProjectBody, type UpdateProjectBody,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { and, asc, count, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { TokenAllowed, User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { listActivities, projectFeed, record } from '../common/activity.js';
import { forbidden, invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor, isUniqueViolation, type Tx } from '../db/db.js';
import { accountLinks, activityLogs, bundles, projectMembers, projects, projectSlack, projectStatuses, projectTypes, tasks, users } from '../db/schema.js';
import { canEdit, canManage, lockProject, projectAccess } from './access.js';
import { listBundles } from './bundles.controller.js';
import { boardSummary } from '../tasks/task-query.js';
import { insertProject } from './insert-project.js';

const ROLE_NAMES: Record<Role, string> = { manager: '프로젝트 관리자', member: '멤버' };

/** 키가 겹쳐 저장하지 못한 것을 알린다. 보관한 프로젝트의 키와 겹쳐도 같다. */
const keyTaken = (error: unknown) => (isUniqueViolation(error) ? invalid({ key: '이미 쓰는 키입니다.' }) : error);

const summary = (user: CurrentUser, project: typeof projects.$inferSelect, role: Role | null): ProjectSummary => ({
  id: project.id,
  name: project.name,
  key: project.key,
  description: project.description,
  isPublic: project.isPublic,
  canEdit: canEdit(user, role),
  canManage: canManage(user, role),
});

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @TokenAllowed()
  @Get()
  async list(@User() user: CurrentUser): Promise<Page<ProjectSummary>> {
    const rows = await this.visible(user);
    return { items: rows.map((r) => summary(user, r.project, r.role)), nextCursor: null };
  }

  /** 볼 수 있는 모든 프로젝트의 묶음과 업무 수. 왼쪽 메뉴가 프로젝트마다 요청하지 않게 한꺼번에 준다. */
  @Get('bundles')
  async bundles(@User() user: CurrentUser): Promise<Page<ProjectBundles>> {
    const rows = await this.visible(user);
    return { items: await listBundles(this.db, rows.map((r) => r.project.id)), nextCursor: null };
  }

  /** 볼 수 있는 프로젝트를 만든 순서대로 읽는다. */
  private visible(user: CurrentUser) {
    return this.db
      .select({ project: projects, role: projectMembers.role })
      .from(projects)
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
      .where(and(isNull(projects.archivedAt), user.isAdmin ? undefined : or(isNotNull(projectMembers.role), eq(projects.isPublic, true))))
      .orderBy(asc(projects.createdAt));
  }

  /** 보관한 프로젝트. 최근에 보관한 것부터 준다. 관리자만 본다. */
  @Get('archived')
  async archived(@User() user: CurrentUser): Promise<Page<ArchivedProject>> {
    if (!user.isAdmin) throw forbidden();
    const rows = await this.db
      .select({
        project: projects, archiverName: users.name,
        taskCount: sql<number>`(select count(*)::int from ${tasks} where ${tasks.projectId} = ${projects.id})`,
      })
      .from(projects).leftJoin(users, eq(users.id, projects.archivedBy))
      .where(isNotNull(projects.archivedAt)).orderBy(desc(projects.archivedAt), desc(projects.id));
    return {
      items: rows.map(({ project, archiverName, taskCount }) => ({
        id: project.id, name: project.name, key: project.key, description: project.description, archivedAt: project.archivedAt!.toISOString(),
        archivedBy: project.archivedBy ? { id: project.archivedBy, name: archiverName! } : null, taskCount,
      })),
      nextCursor: null,
    };
  }

  /**
   * 보관한다. 업무, 댓글, 파일, 설정은 그대로 두고 누구에게도 보이지 않게만 한다. 관리자가 되돌릴 수 있다.
   * 프로젝트를 혼자 잡으므로, 진행 중이던 업무 등록·수정과 설정 변경이 끝난 뒤에 보관되고 그 뒤의 것은 404가 된다.
   * 댓글, 파일, 휴지통처럼 업무만 잡는 저장은 보관과 겹치면 직후에 들어갈 수 있다. 보관은 아무것도 지우지 않으므로 그대로 둔다.
   */
  @Delete(':id')
  @HttpCode(204)
  async archive(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await projectAccess(this.db, user, id);
    if (!user.isAdmin) throw forbidden('프로젝트는 관리자만 보관할 수 있습니다.');
    await this.db.transaction(async (tx) => {
      await lockProject(tx, id, 'change');
      const [project] = await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.id, id), isNull(projects.archivedAt)));
      if (!project) throw notFound();
      await tx.update(projects).set({ archivedAt: new Date(), archivedBy: user.id }).where(eq(projects.id, id));
      await record(tx, { action: 'project.archived', actorId: user.id, projectId: id, changes: [{ field: 'name', from: null, to: project.name }] });
    });
  }

  /** 보관한 프로젝트를 되돌린다. 멤버와 업무가 보관하기 전 그대로 돌아온다. */
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<ProjectDetail> {
    // 보관한 프로젝트는 관리자가 아니면 있는지도 알 수 없다.
    if (!user.isAdmin) throw notFound();
    await this.db.transaction(async (tx) => {
      await lockProject(tx, id, 'change');
      const [project] = await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.id, id), isNotNull(projects.archivedAt)));
      if (!project) throw notFound();
      await tx.update(projects).set({ archivedAt: null, archivedBy: null }).where(eq(projects.id, id));
      await record(tx, { action: 'project.restored', actorId: user.id, projectId: id, changes: [{ field: 'name', from: null, to: project.name }] });
    });
    return this.detail(user, id);
  }

  /** 보관한 프로젝트를 완전히 지운다. 업무, 댓글, 파일, 묶음, 설정이 모두 지워지고 되돌릴 수 없다. 이력은 남는다. */
  @Delete(':id/permanent')
  @HttpCode(204)
  async purge(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    if (!user.isAdmin) throw notFound();
    await this.db.transaction(async (tx) => {
      // 초대를 받아들이는 요청은 초대 → 프로젝트 순으로 잡는다. 같은 순서로 잡아야 서로 기다리다 멈추지 않는다.
      await tx.update(accountLinks).set({ projectIds: sql`array_remove(${accountLinks.projectIds}, ${id}::uuid)` }).where(sql`${id}::uuid = any(${accountLinks.projectIds})`);
      await lockProject(tx, id, 'change');
      const [project] = await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.id, id), isNotNull(projects.archivedAt)));
      if (!project) throw notFound();
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(tasks).where(eq(tasks.projectId, id));
      // 업무가 상태, 유형, 묶음을 가리키므로 업무부터 지운다. 댓글과 파일은 업무와 함께 지워진다.
      await tx.delete(tasks).where(eq(tasks.projectId, id));
      await tx.delete(bundles).where(eq(bundles.projectId, id));
      await tx.delete(projectStatuses).where(eq(projectStatuses.projectId, id));
      await tx.delete(projectTypes).where(eq(projectTypes.projectId, id));
      await tx.delete(projectMembers).where(eq(projectMembers.projectId, id));
      await tx.delete(projectSlack).where(eq(projectSlack.projectId, id));
      await tx.delete(projects).where(eq(projects.id, id));
      // 프로젝트가 없어져 그 이력을 열 곳이 없으므로, 전체 설정 이력에 보이도록 프로젝트 없이 남긴다.
      await record(tx, { action: 'project.purged', actorId: user.id, changes: [{ field: 'name', from: project.name, to: null }, { field: 'tasks', from: null, to: String(n) }] });
    });
  }

  @Post()
  async create(@User() user: CurrentUser, @Body(new ZodPipe(createProjectBody)) body: CreateProjectBody): Promise<ProjectDetail> {
    if (!user.isAdmin) throw forbidden();
    const id = await this.db.transaction((tx) => insertProject(tx, body, user)).catch((error: unknown) => { throw keyTaken(error); });
    return this.detail(user, id);
  }

  @TokenAllowed()
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<ProjectDetail> {
    const { project, role } = await projectAccess(this.db, user, id);
    const [statuses, types, members] = await Promise.all([
      this.db
        .select({ id: projectStatuses.id, name: projectStatuses.name, kind: projectStatuses.kind })
        .from(projectStatuses).where(eq(projectStatuses.projectId, id)).orderBy(asc(projectStatuses.position)),
      this.db
        .select({ id: projectTypes.id, name: projectTypes.name, kind: projectTypes.kind })
        .from(projectTypes).where(eq(projectTypes.projectId, id)).orderBy(asc(projectTypes.position)),
      this.db
        .select({ id: users.id, name: users.name, loginId: users.loginId, role: projectMembers.role })
        .from(projectMembers).innerJoin(users, eq(users.id, projectMembers.userId))
        .where(eq(projectMembers.projectId, id)).orderBy(asc(projectMembers.createdAt)),
    ]);
    return { ...summary(user, project, role), statuses, types, members };
  }

  @Patch(':id')
  async update(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Body(new ZodPipe(updateProjectBody)) body: UpdateProjectBody,
  ): Promise<ProjectDetail> {
    await projectAccess(this.db, user, id, 'manage');
    if (body.isPublic !== undefined && !user.isAdmin) throw forbidden('공개 범위는 관리자만 바꿀 수 있습니다.');
    if (body.key !== undefined && !user.isAdmin) throw forbidden('키는 관리자만 바꿀 수 있습니다.');
    const visibility = (isPublic: boolean) => (isPublic ? '전체 공개' : '멤버만');
    await this.db.transaction(async (tx) => {
      // 잠근 뒤 읽어야 이력의 이전 값이 실제 이전 값과 같다.
      const [project] = await tx.select().from(projects).where(eq(projects.id, id)).for('update');
      // 권한을 확인한 뒤에 보관됐을 수 있다.
      if (!project || project.archivedAt) throw notFound();
      const changes: Change[] = [];
      if (body.name !== undefined && body.name !== project.name) changes.push({ field: 'name', from: project.name, to: body.name });
      if (body.key !== undefined && body.key !== project.key) changes.push({ field: 'key', from: project.key, to: body.key });
      if (body.description !== undefined && body.description !== project.description) {
        changes.push({ field: 'description', from: project.description, to: body.description });
      }
      if (body.isPublic !== undefined && body.isPublic !== project.isPublic) {
        changes.push({ field: 'visibility', from: visibility(project.isPublic), to: visibility(body.isPublic) });
      }
      if (!changes.length) return;
      await tx.update(projects).set(body).where(eq(projects.id, id));
      await record(tx, { action: 'project.updated', actorId: user.id, projectId: id, changes });
    }).catch((error: unknown) => { throw keyTaken(error); });
    return this.detail(user, id);
  }

  @Put(':id/members/:userId')
  async putMember(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Param('userId', IdPipe) userId: string,
    @Body(new ZodPipe(memberBody)) { role }: { role: Role },
  ): Promise<ProjectMember> {
    await projectAccess(this.db, user, id, 'manage');
    return this.db.transaction(async (tx) => {
      await this.holdOpen(tx, id);
      const [target] = await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deactivatedAt))).for('update');
      if (!target) throw notFound();
      // 멤버만 담당자가 될 수 있다. 관리자는 사이트를 관리하는 계정이라 업무를 맡지 않는다.
      if (target.isAdmin) throw forbidden('관리자는 프로젝트 멤버로 넣을 수 없습니다.');
      const current = await this.memberRole(tx, id, userId);
      if (role === 'manager' || current === 'manager') this.requireAdminForManager(user);
      if (current !== role) {
        await tx
          .insert(projectMembers).values({ projectId: id, userId, role })
          .onConflictDoUpdate({ target: [projectMembers.projectId, projectMembers.userId], set: { role } });
        const changes: Change[] = current
          ? [{ field: 'member', from: target.name, to: target.name }, { field: 'role', from: ROLE_NAMES[current], to: ROLE_NAMES[role] }]
          : [{ field: 'member', from: null, to: target.name }, { field: 'role', from: null, to: ROLE_NAMES[role] }];
        await record(tx, { action: current ? 'project.member_role_changed' : 'project.member_added', actorId: user.id, projectId: id, changes });
      }
      return { id: target.id, name: target.name, loginId: target.loginId, role };
    });
  }

  @HttpCode(204)
  @Delete(':id/members/:userId')
  async removeMember(@User() user: CurrentUser, @Param('id', IdPipe) id: string, @Param('userId', IdPipe) userId: string): Promise<void> {
    await projectAccess(this.db, user, id, 'manage');
    await this.db.transaction(async (tx) => {
      await this.holdOpen(tx, id);
      const [target] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const current = await this.memberRole(tx, id, userId);
      if (!target || !current) throw notFound();
      if (current === 'manager') this.requireAdminForManager(user);
      await tx.delete(projectMembers).where(and(eq(projectMembers.projectId, id), eq(projectMembers.userId, userId)));
      await record(tx, {
        action: 'project.member_removed', actorId: user.id, projectId: id, changes: [{ field: 'member', from: target.name, to: null }],
      });
    });
  }

  /** 현황판의 칸별, 사람별, 유형별 업무 수. 카드는 GET /tasks?column=으로 칸마다 나눠 읽는다. */
  @Get(':id/board')
  async board(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Query(new ZodPipe(boardQuery)) query: z.output<typeof boardQuery>,
  ): Promise<BoardSummary> {
    await projectAccess(this.db, user, id);
    return boardSummary(this.db, id, query);
  }

  @Get(':id/activities')
  async activities(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Query(new ZodPipe(cursorQuery)) query: { cursor?: string },
  ): Promise<Page<Activity>> {
    await projectAccess(this.db, user, id);
    return listActivities(this.db, and(eq(activityLogs.projectId, id), projectFeed), query.cursor);
  }

  /**
   * 멤버를 바꾸는 동안 프로젝트가 보관되거나 지워지지 않게 잡고, 권한을 확인한 뒤에 보관됐으면 없는 것으로 본다.
   * 보관과 같은 순서(프로젝트 → 사용자)로 잡아야 서로 기다리다 멈추지 않는다.
   */
  private async holdOpen(tx: Tx, id: string): Promise<void> {
    await lockProject(tx, id, 'use');
    const [open] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), isNull(projects.archivedAt)));
    if (!open) throw notFound();
  }

  private requireAdminForManager(user: CurrentUser) {
    if (!user.isAdmin) throw forbidden('프로젝트 관리자는 관리자만 정하거나 뺄 수 있습니다.');
  }

  private async memberRole(db: Executor, projectId: string, userId: string): Promise<Role | null> {
    const [row] = await db
      .select({ role: projectMembers.role }).from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
    return row?.role ?? null;
  }
}
