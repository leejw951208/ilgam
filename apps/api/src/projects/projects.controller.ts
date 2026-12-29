import {
  type Activity, type Change, createProjectBody, type CreateProjectBody, cursorQuery, memberBody, type Page, type ProjectDetail,
  type ProjectMember, type ProjectSummary, type Role, type Unread, updateProjectBody, type UpdateProjectBody,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { and, asc, count, eq, gt, inArray, isNotNull, isNull, max, ne, or } from 'drizzle-orm';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { listActivities, record } from '../common/activity.js';
import { forbidden, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor } from '../db/db.js';
import { activityLogs, projectMembers, projectReads, projects, projectStatuses, projectTypes, users } from '../db/schema.js';
import { canEdit, canManage, projectAccess } from './access.js';
import { insertProject } from './insert-project.js';

/** 프로젝트 이력에 보이는 것. 삭제한 업무는 그 업무의 이력을 열 수 없으므로, 삭제·되돌리기·완전 삭제는 여기에도 보인다. */
const projectLogs = (projectId: string) => and(
  eq(activityLogs.projectId, projectId),
  or(isNull(activityLogs.taskId), inArray(activityLogs.action, ['task.deleted', 'task.restored', 'task.purged'])),
);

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

  @Get(':id/activities')
  async activities(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Query(new ZodPipe(cursorQuery)) query: { cursor?: string },
  ): Promise<Page<Activity>> {
    await projectAccess(this.db, user, id);
    return listActivities(this.db, projectLogs(id), query.cursor);
  }

  /** 마지막으로 확인한 뒤 다른 사람이 바꾼 것의 수. 내가 바꾼 것은 세지 않는다. */
  @Get(':id/activities/unread')
  async unread(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<Unread> {
    await projectAccess(this.db, user, id);
    const [read] = await this.db.select().from(projectReads).where(and(eq(projectReads.userId, user.id), eq(projectReads.projectId, id)));
    const [row] = await this.db
      .select({ n: count() }).from(activityLogs)
      .where(and(projectLogs(id), gt(activityLogs.id, read?.seenId ?? 0), or(isNull(activityLogs.actorId), ne(activityLogs.actorId, user.id))));
    return { count: row!.n, seenId: read?.seenId ?? 0 };
  }

  /** 지금까지의 이력을 확인한 것으로 적어 둔다. */
  @Post(':id/activities/seen')
  @HttpCode(204)
  async seen(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await projectAccess(this.db, user, id);
    const [last] = await this.db.select({ id: max(activityLogs.id) }).from(activityLogs).where(projectLogs(id));
    const seenId = last?.id ?? 0;
    await this.db
      .insert(projectReads).values({ userId: user.id, projectId: id, seenId })
      .onConflictDoUpdate({ target: [projectReads.userId, projectReads.projectId], set: { seenId } });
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
