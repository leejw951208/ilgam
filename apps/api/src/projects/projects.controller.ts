import {
  type Activity, type BoardSummary, boardQuery, type Change, createProjectBody, type CreateProjectBody, cursorQuery, memberBody, type Page, type ProjectDetail,
  type ProjectMember, type ProjectSummary, type Role, updateProjectBody, type UpdateProjectBody,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import type { z } from 'zod';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { listActivities, projectFeed, record } from '../common/activity.js';
import { forbidden, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor } from '../db/db.js';
import { activityLogs, projectMembers, projects, projectStatuses, projectTypes, users } from '../db/schema.js';
import { canEdit, canManage, projectAccess } from './access.js';
import { boardSummary } from '../tasks/task-query.js';
import { insertProject } from './insert-project.js';

const ROLE_NAMES: Record<Role, string> = { manager: '프로젝트 관리자', member: '멤버' };

const summary = (user: CurrentUser, project: typeof projects.$inferSelect, role: Role | null): ProjectSummary => ({
  id: project.id,
  name: project.name,
  description: project.description,
  isPublic: project.isPublic,
  canEdit: canEdit(user, role),
  canManage: canManage(user, role),
});

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@User() user: CurrentUser): Promise<Page<ProjectSummary>> {
    const rows = await this.db
      .select({ project: projects, role: projectMembers.role })
      .from(projects)
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
      .where(user.isAdmin ? undefined : or(isNotNull(projectMembers.role), eq(projects.isPublic, true)))
      .orderBy(asc(projects.createdAt));
    return { items: rows.map((r) => summary(user, r.project, r.role)), nextCursor: null };
  }

  @Post()
  async create(@User() user: CurrentUser, @Body(new ZodPipe(createProjectBody)) body: CreateProjectBody): Promise<ProjectDetail> {
    if (!user.isAdmin) throw forbidden();
    const id = await this.db.transaction((tx) => insertProject(tx, body, user));
    return this.detail(user, id);
  }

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
    const visibility = (isPublic: boolean) => (isPublic ? '전체 공개' : '멤버만');
    await this.db.transaction(async (tx) => {
      // 잠근 뒤 읽어야 이력의 이전 값이 실제 이전 값과 같다.
      const [project] = await tx.select().from(projects).where(eq(projects.id, id)).for('update');
      if (!project) throw notFound();
      const changes: Change[] = [];
      if (body.name !== undefined && body.name !== project.name) changes.push({ field: 'name', from: project.name, to: body.name });
      if (body.description !== undefined && body.description !== project.description) {
        changes.push({ field: 'description', from: project.description, to: body.description });
      }
      if (body.isPublic !== undefined && body.isPublic !== project.isPublic) {
        changes.push({ field: 'visibility', from: visibility(project.isPublic), to: visibility(body.isPublic) });
      }
      if (!changes.length) return;
      await tx.update(projects).set(body).where(eq(projects.id, id));
      await record(tx, { action: 'project.updated', actorId: user.id, projectId: id, changes });
    });
    return this.detail(user, id);
  }

  @Put(':id/members/:userId')
  async putMember(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Param('userId', IdPipe) userId: string,
    @Body(new ZodPipe(memberBody)) { role }: { role: Role },
  ): Promise<ProjectMember> {
    await projectAccess(this.db, user, id, 'manage');
    return this.db.transaction(async (tx) => {
      const [target] = await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deactivatedAt))).for('update');
      if (!target) throw notFound();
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
