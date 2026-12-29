import {
  type Activity, type Change, createTaskBody, type CreateTaskBody, cursorQuery, type Page, type StatusKind, type Task, taskQuery,
  updateTaskBody, type UpdateTaskBody,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { listActivities, record } from '../common/activity.js';
import { forbidden, invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor } from '../db/db.js';
import { activityLogs, bundles, projectMembers, projects, projectStatuses, projectTypes, tasks, users } from '../db/schema.js';
import { canEdit, canManage, projectAccess } from '../projects/access.js';
import { findTask, listTasks } from './task-query.js';

/** 삭제한 사람이 스스로 되돌릴 수 있는 시간 */
const UNDO_MS = 10 * 60_000;

/** 상태가 바뀔 때 시작일과 완료일에 생기는 변화 */
export function statusDates(from: StatusKind, to: StatusKind, now: Date): { startedAt?: Date | null; completedAt?: Date | null } {
  return {
    ...(to === 'todo' ? { startedAt: null } : from === 'todo' ? { startedAt: now } : {}),
    ...(to === 'done' ? { completedAt: now } : from === 'done' ? { completedAt: null } : {}),
  };
}

@Controller('tasks')
export class TasksController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@User() user: CurrentUser, @Query(new ZodPipe(taskQuery)) query: z.output<typeof taskQuery>): Promise<Page<Task>> {
    if (query.deleted && !query.projectId) throw invalid({ projectId: '휴지통은 프로젝트를 골라야 볼 수 있습니다.' });
    if (query.projectId) await projectAccess(this.db, user, query.projectId, query.deleted ? 'manage' : 'view');
    return listTasks(this.db, user, query);
  }

  @Post()
  async create(@User() user: CurrentUser, @Body(new ZodPipe(createTaskBody)) body: CreateTaskBody): Promise<Task> {
    const id = await this.db.transaction(async (tx) => {
      const projectId = body.projectId ?? (await this.defaultProject(tx, user));
      const { role } = await projectAccess(tx, user, projectId, 'edit');
      const type = body.typeId
        ? await this.findType(tx, projectId, body.typeId)
        : (await tx.select().from(projectTypes).where(and(eq(projectTypes.projectId, projectId), eq(projectTypes.kind, 'other'))))[0]!;
      const [todo] = await tx
        .select().from(projectStatuses).where(and(eq(projectStatuses.projectId, projectId), eq(projectStatuses.kind, 'todo')));
      if (body.bundleId) await this.findBundle(tx, projectId, body.bundleId);
      const assigneeId = body.assigneeId === undefined ? (role ? user.id : null) : body.assigneeId;
      if (assigneeId) await this.findAssignee(tx, projectId, assigneeId);
      const [task] = await tx
        .insert(tasks)
        .values({
          projectId, title: body.title, typeId: type.id, statusId: todo!.id, bundleId: body.bundleId, assigneeId, dueDate: body.dueDate, createdBy: user.id,
        })
        .returning();
      await tx.update(users).set({ lastProjectId: projectId }).where(eq(users.id, user.id));
      await record(tx, {
        action: 'task.created', actorId: user.id, projectId, taskId: task!.id, changes: [{ field: 'title', from: null, to: body.title }],
      });
      return task!.id;
    });
    return this.detail(user, id);
  }

  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<Task> {
    const task = await findTask(this.db, user, id);
    if (!task) throw notFound();
    return task;
  }

  @Patch(':id')
  async update(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Body(new ZodPipe(updateTaskBody)) body: UpdateTaskBody,
  ): Promise<Task> {
    await this.db.transaction(async (tx) => {
      // 잠근 뒤 읽어야 이력의 이전 값이 실제 이전 값과 같다.
      const [locked] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt))).for('update');
      if (!locked) throw notFound();
      const { projectId } = locked;
      await projectAccess(tx, user, projectId, 'edit');
      const before = (await findTask(tx, user, id))!;
      const set: Partial<typeof tasks.$inferInsert> = {};
      const changes: Change[] = [];

      if (body.title !== undefined && body.title !== before.title) {
        set.title = body.title;
        changes.push({ field: 'title', from: before.title, to: body.title });
      }
      if (body.description !== undefined && body.description !== before.description) {
        set.description = body.description;
        changes.push({ field: 'description', from: before.description, to: body.description });
      }
      if (body.typeId !== undefined && body.typeId !== before.type.id) {
        const type = await this.findType(tx, projectId, body.typeId);
        set.typeId = type.id;
        changes.push({ field: 'type', from: before.type.name, to: type.name });
      }
      if (body.statusId !== undefined && body.statusId !== before.status.id) {
        const [status] = await tx
          .select().from(projectStatuses).where(and(eq(projectStatuses.projectId, projectId), eq(projectStatuses.id, body.statusId)));
        if (!status) throw invalid({ statusId: '이 프로젝트에 없는 상태입니다.' });
        // 자리를 따로 정하지 않으면 옮겨 간 칸의 맨 위에 놓는다.
        Object.assign(set, { statusId: status.id, boardOrder: -Date.now() }, statusDates(before.status.kind, status.kind, new Date()));
        changes.push({ field: 'status', from: before.status.name, to: status.name });
      }
      if (body.bundleId !== undefined && body.bundleId !== (before.bundle?.id ?? null)) {
        const name = body.bundleId ? await this.findBundle(tx, projectId, body.bundleId) : null;
        set.bundleId = body.bundleId;
        changes.push({ field: 'bundle', from: before.bundle?.name ?? null, to: name });
      }
      if (body.assigneeId !== undefined && body.assigneeId !== (before.assignee?.id ?? null)) {
        const name = body.assigneeId ? await this.findAssignee(tx, projectId, body.assigneeId) : null;
        set.assigneeId = body.assigneeId;
        changes.push({ field: 'assignee', from: before.assignee?.name ?? null, to: name });
      }
      if (body.dueDate !== undefined && body.dueDate !== before.dueDate) {
        set.dueDate = body.dueDate;
        changes.push({ field: 'dueDate', from: before.dueDate, to: body.dueDate });
      }
      if (body.beforeId !== undefined) set.boardOrder = await this.placeBefore(tx, projectId, set.statusId ?? before.status.id, id, body.beforeId);
      if (!changes.length && set.boardOrder === undefined) return;
      await tx.update(tasks).set({ ...set, updatedAt: new Date() }).where(eq(tasks.id, id));
      // 칸 안에서 자리만 바꾼 것은 이력에 남기지 않는다.
      if (changes.length) await record(tx, { action: 'task.updated', actorId: user.id, projectId, taskId: id, changes });
    });
    return this.detail(user, id);
  }

  /** 휴지통으로 옮긴다. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt))).for('update');
      if (!task) throw notFound();
      await projectAccess(tx, user, task.projectId, 'edit');
      await tx.update(tasks).set({ deletedAt: new Date(), deletedBy: user.id }).where(eq(tasks.id, id));
      await record(tx, {
        action: 'task.deleted', actorId: user.id, projectId: task.projectId, taskId: id, changes: [{ field: 'title', from: null, to: task.title }],
      });
    });
  }

  /** 프로젝트 관리자는 언제든, 삭제한 사람은 잠깐 동안 되돌릴 수 있다. */
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<Task> {
    await this.db.transaction(async (tx) => {
      const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, id), isNotNull(tasks.deletedAt))).for('update');
      if (!task) throw notFound();
      const { role } = await projectAccess(tx, user, task.projectId);
      const own = task.deletedBy === user.id && canEdit(user, role) && Date.now() - task.deletedAt!.getTime() < UNDO_MS;
      if (!canManage(user, role) && !own) throw forbidden('휴지통의 업무는 프로젝트 관리자가 되돌릴 수 있습니다.');
      await tx.update(tasks).set({ deletedAt: null, deletedBy: null }).where(eq(tasks.id, id));
      await record(tx, {
        action: 'task.restored', actorId: user.id, projectId: task.projectId, taskId: id, changes: [{ field: 'title', from: null, to: task.title }],
      });
    });
    return this.detail(user, id);
  }

  /** 휴지통에서 완전히 지운다. 이력은 남는다. */
  @Delete(':id/permanent')
  @HttpCode(204)
  async purge(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, id)).for('update');
      if (!task) throw notFound();
      await projectAccess(tx, user, task.projectId, 'manage');
      if (!task.deletedAt) throw notFound();
      await tx.delete(tasks).where(eq(tasks.id, id));
      await record(tx, {
        action: 'task.purged', actorId: user.id, projectId: task.projectId, taskId: id, changes: [{ field: 'title', from: task.title, to: null }],
      });
    });
  }

  @Get(':id/activities')
  async activities(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Query(new ZodPipe(cursorQuery)) query: { cursor?: string },
  ): Promise<Page<Activity>> {
    await this.detail(user, id);
    return listActivities(this.db, eq(activityLogs.taskId, id), query.cursor);
  }

  /** 마지막에 쓴 프로젝트. 쓸 수 없으면 등록할 수 있는 프로젝트 중 가장 먼저 만든 것 */
  private async defaultProject(db: Executor, user: CurrentUser): Promise<string> {
    const editable = await db
      .select({ id: projects.id })
      .from(projects)
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
      .where(user.isAdmin ? undefined : isNotNull(projectMembers.role))
      .orderBy(asc(projects.createdAt));
    const chosen = editable.find((p) => p.id === user.lastProjectId) ?? editable[0];
    if (!chosen) throw invalid({ projectId: '업무를 등록할 수 있는 프로젝트가 없습니다. 관리자에게 요청하세요.' });
    return chosen.id;
  }

  private async findType(db: Executor, projectId: string, typeId: string) {
    const [type] = await db.select().from(projectTypes).where(and(eq(projectTypes.projectId, projectId), eq(projectTypes.id, typeId)));
    if (!type) throw invalid({ typeId: '이 프로젝트에 없는 유형입니다.' });
    return type;
  }

  /** 같은 칸의 beforeId 바로 앞(null이면 맨 아래)에 놓을 때의 자리 값 */
  private async placeBefore(db: Executor, projectId: string, statusId: string, id: string, beforeId: string | null): Promise<number> {
    const column = await db
      .select({ id: tasks.id, order: tasks.boardOrder })
      .from(tasks)
      .where(and(eq(tasks.projectId, projectId), eq(tasks.statusId, statusId), isNull(tasks.deletedAt), ne(tasks.id, id)))
      .orderBy(asc(tasks.boardOrder), desc(tasks.createdAt), desc(tasks.id));
    if (beforeId === null) return column.length ? column.at(-1)!.order + 1000 : -Date.now();
    const at = column.findIndex((task) => task.id === beforeId);
    if (at < 0) throw invalid({ beforeId: '같은 칸에 있는 업무 앞에만 놓을 수 있습니다.' });
    const next = column[at]!.order;
    return at === 0 ? next - 1000 : (column[at - 1]!.order + next) / 2;
  }

  private async findBundle(db: Executor, projectId: string, bundleId: string): Promise<string> {
    const [bundle] = await db.select({ name: bundles.name }).from(bundles).where(and(eq(bundles.projectId, projectId), eq(bundles.id, bundleId)));
    if (!bundle) throw invalid({ bundleId: '이 프로젝트에 없는 묶음입니다.' });
    return bundle.name;
  }

  private async findAssignee(db: Executor, projectId: string, userId: string): Promise<string> {
    const [member] = await db
      .select({ name: users.name })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
    if (!member) throw invalid({ assigneeId: '이 프로젝트의 멤버만 담당자로 정할 수 있습니다.' });
    return member.name;
  }
}
