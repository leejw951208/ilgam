import {
  type Activity, type Change, createTaskBody, type CreateTaskBody, cursorQuery, type MyCounts, type Page, searchQuery, type StatusKind, type Task, taskQuery,
  updateTaskBody, type UpdateTaskBody, updateTasksBody, type UpdateTasksBody,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull, min, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { TokenAllowed, User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { listActivities, record } from '../common/activity.js';
import { ApiError, forbidden, invalid, notFound } from '../common/errors.js';
import { IdPipe, TaskRefPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor, type Tx } from '../db/db.js';
import { activityLogs, bundles, projectMembers, projects, projectStatuses, projectTypes, tasks, users } from '../db/schema.js';
import { canEdit, canManage, lockProject, projectAccess } from '../projects/access.js';
import { plain, SlackService } from '../projects/slack.service.js';
import { PushService } from '../push/push.service.js';
import { countMine, findTask, findTasks, listTasks, searchTasks } from './task-query.js';

/** 현황판에서 이웃한 카드 사이에 두는 자리 값의 간격 */
export const ORDER_GAP = 1000;

/** 삭제한 사람이 스스로 되돌릴 수 있는 시간 */
const UNDO_MS = 10 * 60_000;

/** 여러 업무를 한 번에 바꿨을 때 Slack에 적는 업무 수 */
const NEWS_LIMIT = 20;

/** 저장한 뒤 알릴 변화. assignee는 새로 맡은 다른 사람의 이름이다. */
interface News { assignee?: string; done?: boolean }

/** 상태가 바뀔 때 시작일과 완료일에 생기는 변화 */
export function statusDates(from: StatusKind, to: StatusKind, now: Date): { startedAt?: Date | null; completedAt?: Date | null } {
  return {
    ...(to === 'todo' ? { startedAt: null } : from === 'todo' ? { startedAt: now } : {}),
    ...(to === 'done' ? { completedAt: now } : from === 'done' ? { completedAt: null } : {}),
  };
}

const inColumn = (projectId: string, statusId: string) => and(eq(tasks.projectId, projectId), eq(tasks.statusId, statusId), isNull(tasks.deletedAt));

/** 칸 맨 위에 놓을 때의 자리 값. 동시에 놓여 값이 같아지면 나중에 등록한 것이 위로 보인다. */
export async function topOf(db: Executor, projectId: string, statusId: string): Promise<number> {
  const [row] = await db.select({ top: min(tasks.boardOrder) }).from(tasks).where(inColumn(projectId, statusId));
  return row?.top == null ? 0 : row.top - ORDER_GAP;
}

/** 같은 칸에 놓는 요청을 한 번에 하나씩 처리하려고 칸(상태 행)을 잡는다. 그래야 두 사람이 같은 자리 값을 받지 않는다. 업무가 상태를 가리키는지 확인하는 것은 막지 않는다. */
async function lockColumn(tx: Tx, projectId: string, statusId: string): Promise<void> {
  await tx.select({ id: projectStatuses.id }).from(projectStatuses)
    .where(and(eq(projectStatuses.projectId, projectId), eq(projectStatuses.id, statusId))).for('no key update');
}

/** 같은 칸의 어느 카드 바로 앞(before, null이면 맨 아래)이나 바로 뒤(after)에 놓을 때의 자리 값. 부르기 전에 lockColumn으로 칸을 잡아 둔다. */
async function place(tx: Tx, projectId: string, statusId: string, id: string, where: { before: string | null } | { after: string }): Promise<number> {
  const others = and(inColumn(projectId, statusId), ne(tasks.id, id));
  const anchorId = 'after' in where ? where.after : where.before;
  if (anchorId === null) {
    const [last] = await tx.select({ order: tasks.boardOrder }).from(tasks).where(others).orderBy(desc(tasks.boardOrder), asc(tasks.createdAt), asc(tasks.id)).limit(1);
    return last ? last.order + ORDER_GAP : 0;
  }
  /** 기준 카드와 그 옆 카드 사이의 값. 사이가 다 차서 값을 낼 수 없으면 null */
  const between = async (): Promise<number | null> => {
    const [anchor] = await tx.select({ order: tasks.boardOrder, createdAt: tasks.createdAt, id: tasks.id }).from(tasks).where(and(others, eq(tasks.id, anchorId)));
    if (!anchor) throw invalid({ ['after' in where ? 'afterId' : 'beforeId']: '같은 칸에 있는 업무 옆에만 놓을 수 있습니다.' });
    // 화면은 자리 값이 작은 것부터, 같으면 나중에 등록한 것부터 보인다. 그 순서로 기준 카드의 바로 위나 바로 아래 카드를 찾는다.
    // 자리 값의 범위를 먼저 걸어 (프로젝트, 상태, 자리 값) 인덱스에서 기준 카드 옆만 읽게 한다.
    const key = sql`(${anchor.createdAt.toISOString()}::timestamptz, ${anchor.id}::uuid)`;
    const [neighbor] = 'after' in where
      ? await tx.select({ order: tasks.boardOrder }).from(tasks)
        .where(and(others, sql`${tasks.boardOrder} >= ${anchor.order} and (${tasks.boardOrder} > ${anchor.order} or (${tasks.createdAt}, ${tasks.id}) < ${key})`))
        .orderBy(asc(tasks.boardOrder), desc(tasks.createdAt), desc(tasks.id)).limit(1)
      : await tx.select({ order: tasks.boardOrder }).from(tasks)
        .where(and(others, sql`${tasks.boardOrder} <= ${anchor.order} and (${tasks.boardOrder} < ${anchor.order} or (${tasks.createdAt}, ${tasks.id}) > ${key})`))
        .orderBy(desc(tasks.boardOrder), asc(tasks.createdAt), asc(tasks.id)).limit(1);
    if (!neighbor) return 'after' in where ? anchor.order + ORDER_GAP : anchor.order - ORDER_GAP;
    const [low, high] = 'after' in where ? [anchor.order, neighbor.order] : [neighbor.order, anchor.order];
    const middle = (low + high) / 2;
    return low < middle && middle < high ? middle : null;
  };
  const value = await between();
  if (value !== null) return value;
  // 같은 자리에 여러 번 끼워 넣어 사이가 다 찼다. 칸 전체를 보이는 순서대로 다시 벌려 놓는다.
  await tx.execute(sql`
    update tasks set board_order = placed.n * ${ORDER_GAP}
    from (
      select id, row_number() over (order by board_order asc, created_at desc, id desc) as n
      from tasks where project_id = ${projectId} and status_id = ${statusId} and deleted_at is null and id <> ${id}
    ) as placed
    where tasks.id = placed.id`);
  return (await between())!;
}

@Controller('tasks')
export class TasksController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(SlackService) private readonly slack: SlackService,
    @Inject(PushService) private readonly push: PushService,
  ) {}

  @TokenAllowed()
  @Get()
  async list(@User() user: CurrentUser, @Query(new ZodPipe(taskQuery)) query: z.output<typeof taskQuery>): Promise<Page<Task>> {
    if (query.deleted && !query.projectId) throw invalid({ projectId: '휴지통은 프로젝트를 골라야 볼 수 있습니다.' });
    if (query.projectId) await projectAccess(this.db, user, query.projectId, query.deleted ? 'manage' : 'view');
    const { column: columnId, ...rest } = query;
    if (!columnId) return listTasks(this.db, user, rest);
    if (!query.projectId) throw invalid({ projectId: '칸은 프로젝트를 골라야 볼 수 있습니다.' });
    const [column] = await this.db
      .select({ id: projectStatuses.id, kind: projectStatuses.kind }).from(projectStatuses)
      .where(and(eq(projectStatuses.projectId, query.projectId), eq(projectStatuses.id, columnId)));
    if (!column) throw invalid({ column: '이 프로젝트에 없는 상태입니다.' });
    return listTasks(this.db, user, { ...rest, column });
  }

  /** 볼 수 있는 모든 프로젝트에서 찾는다. 프로젝트를 고르면 그 안에서만 찾는다. */
  @TokenAllowed()
  @Get('search')
  async search(@User() user: CurrentUser, @Query(new ZodPipe(searchQuery)) query: z.output<typeof searchQuery>): Promise<Page<Task>> {
    if (query.projectId) await projectAccess(this.db, user, query.projectId);
    return searchTasks(this.db, user, query);
  }

  /** 내가 맡은 남은 업무를 마감별로 센다. */
  @Get('mine')
  mine(@User() user: CurrentUser): Promise<MyCounts> {
    return countMine(this.db, user);
  }

  @TokenAllowed()
  @Post()
  async create(@User() user: CurrentUser, @Body(new ZodPipe(createTaskBody)) body: CreateTaskBody): Promise<Task> {
    const id = await this.db.transaction(async (tx) => {
      const projectId = body.projectId ?? (await this.defaultProject(tx, user));
      await lockProject(tx, projectId, 'use');
      const { role } = await projectAccess(tx, user, projectId, 'edit');
      const type = body.typeId
        ? await this.findType(tx, projectId, body.typeId)
        : (await tx.select().from(projectTypes).where(and(eq(projectTypes.projectId, projectId), eq(projectTypes.kind, 'other'))))[0]!;
      const [todo] = await tx
        .select().from(projectStatuses).where(and(eq(projectStatuses.projectId, projectId), eq(projectStatuses.kind, 'todo')));
      if (body.bundleId) await this.findBundle(tx, projectId, body.bundleId);
      const assigneeId = body.assigneeId === undefined ? (role ? user.id : null) : body.assigneeId;
      if (assigneeId) await this.findAssignee(tx, projectId, assigneeId);
      // 프로젝트의 다음 번호를 올리며 가져온다. 프로젝트 행을 잡으므로 같은 프로젝트에 동시에 등록해도 번호가 겹치지 않고,
      // 업무를 세지 않으므로 지운 업무의 번호를 다시 쓰지 않는다. 등록이 실패하면 올린 번호도 함께 되돌아간다.
      const [next] = await tx
        .update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` }).where(eq(projects.id, projectId))
        .returning({ number: sql<number>`${projects.nextTaskNumber} - 1` });
      const [task] = await tx
        .insert(tasks)
        .values({
          projectId, number: next!.number, title: body.title, description: body.description, typeId: type.id, statusId: todo!.id, boardOrder: await topOf(tx, projectId, todo!.id),
          bundleId: body.bundleId, assigneeId, dueDate: body.dueDate, createdBy: user.id,
        })
        .returning();
      await tx.update(users).set({ lastProjectId: projectId }).where(eq(users.id, user.id));
      await record(tx, {
        action: 'task.created', actorId: user.id, projectId, taskId: task!.id, changes: [{ field: 'title', from: null, to: body.title }],
      });
      return task!.id;
    });
    const task = await this.detail(user, id);
    if (task.assignee && task.assignee.id !== user.id) this.announce(user, task, { assignee: task.assignee.name });
    return task;
  }

  /** id 대신 업무 번호(WEB-12)로도 찾는다. */
  @TokenAllowed()
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', TaskRefPipe) id: string): Promise<Task> {
    const task = await findTask(this.db, user, id);
    if (!task) throw notFound();
    return task;
  }

  @TokenAllowed()
  @Patch(':id')
  async update(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Body(new ZodPipe(updateTaskBody)) body: UpdateTaskBody,
  ): Promise<Task> {
    const news = await this.db.transaction(async (tx) => {
      // 업무는 프로젝트를 옮기지 않으므로 잠그기 전에 읽어도 된다. 프로젝트를 업무보다 먼저 잡는다.
      const [found] = await tx.select({ projectId: tasks.projectId, statusId: tasks.statusId }).from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
      if (!found) throw notFound();
      const { projectId } = found;
      await lockProject(tx, projectId, 'use');
      // 자리를 정하는 요청은 놓을 칸을 업무보다 먼저 잡는다. 칸을 다시 벌려 놓을 때 그 칸의 다른 업무도 고치는데,
      // 업무를 먼저 잡으면 같은 칸의 카드를 옮기는 두 요청이 서로의 업무를 기다리다 멈춘다.
      const placing = body.beforeId !== undefined || body.afterId !== undefined;
      if (placing) await lockColumn(tx, projectId, body.statusId ?? found.statusId);
      // 잠근 뒤 읽어야 이력의 이전 값이 실제 이전 값과 같다.
      const [locked] = await tx.select({ statusId: tasks.statusId }).from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt))).for('update');
      if (!locked) throw notFound();
      // 칸을 잡는 사이에 다른 사람이 이 업무를 다른 칸으로 옮겼으면, 잡아 둔 칸이 놓을 칸이 아니다.
      if (placing && body.statusId === undefined && locked.statusId !== found.statusId) {
        throw new ApiError(409, 'CONFLICT', '다른 사람이 방금 이 업무를 옮겼습니다. 다시 해 보세요.');
      }
      await projectAccess(tx, user, projectId, 'edit');
      return this.apply(tx, user, projectId, id, body);
    });
    const task = await this.detail(user, id);
    if (news.assignee || news.done) this.announce(user, task, news);
    return task;
  }

  /**
   * 여러 업무를 한 번에 바꾼다. 하나라도 바꿀 수 없으면 아무것도 바꾸지 않는다.
   * 옮겨 간 칸에서는 먼저 적은 업무가 위에 놓이게 뒤에서부터 바꾼다.
   */
  @Patch()
  @HttpCode(204)
  async updateMany(@User() user: CurrentUser, @Body(new ZodPipe(updateTasksBody)) body: z.infer<typeof updateTasksBody>): Promise<void> {
    const ids = body.tasks.map(({ id }) => id);
    const live = and(inArray(tasks.id, ids), isNull(tasks.deletedAt));
    const news = new Map<string, News>();
    await this.db.transaction(async (tx) => {
      const found = await tx.select({ projectId: tasks.projectId }).from(tasks).where(live);
      if (found.length !== ids.length) throw notFound();
      // 프로젝트, 칸, 업무 순으로, 저마다 id 순으로 잡는다. 카드를 옮기는 요청이 칸을 잡고 그 칸의 업무를 고치므로,
      // 칸을 먼저 잡지 않으면 업무를 하나씩 나눠 쥔 채 서로 기다리다 멈춘다.
      const projectIds = [...new Set(found.map(({ projectId }) => projectId))].sort();
      for (const projectId of projectIds) {
        await lockProject(tx, projectId, 'use');
        await projectAccess(tx, user, projectId, 'edit');
      }
      // 읽고 나서 잡기 전에 다른 칸으로 옮겨진 업무가 있을 수 있어, 그 프로젝트의 칸을 모두 잡는다.
      await tx.select({ id: projectStatuses.id }).from(projectStatuses)
        .where(inArray(projectStatuses.projectId, projectIds)).orderBy(asc(projectStatuses.id)).for('no key update');
      const locked = await tx.select({ id: tasks.id, projectId: tasks.projectId }).from(tasks).where(live).orderBy(asc(tasks.id)).for('update');
      if (locked.length !== ids.length) throw notFound();
      const projectOf = new Map(locked.map((task) => [task.id, task.projectId]));
      for (const { id, ...change } of body.tasks.toReversed()) news.set(id, await this.apply(tx, user, projectOf.get(id)!, id, change));
    });
    if (body.undo) return;
    const told = ids.filter((id) => news.get(id)!.assignee || news.get(id)!.done);
    const changed = new Map((await findTasks(this.db, user, told)).map((task) => [task.id, task]));
    this.announceMany(user, told.flatMap((id) => (changed.has(id) ? [{ task: changed.get(id)!, ...news.get(id)! }] : [])));
  }

  /** 잠가 둔 업무 하나를 고치고 이력을 남긴다. 저장이 끝난 뒤 알릴 변화를 돌려준다. */
  private async apply(tx: Tx, user: CurrentUser, projectId: string, id: string, body: UpdateTaskBody & { order?: number }): Promise<News> {
    const news: News = {};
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
      set.statusId = status.id;
      // 자리를 따로 정하지 않으면 옮겨 간 칸의 맨 위에 놓는다.
      if (body.beforeId === undefined && body.afterId === undefined) set.boardOrder = body.order ?? await topOf(tx, projectId, status.id);
      const dates = statusDates(before.status.kind, status.kind, new Date());
      if (dates.startedAt !== undefined) set.startedAt = dates.startedAt;
      if (dates.completedAt !== undefined) set.completedAt = dates.completedAt;
      news.done = status.kind === 'done';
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
      if (name && body.assigneeId !== user.id) news.assignee = name;
      changes.push({ field: 'assignee', from: before.assignee?.name ?? null, to: name });
    }
    if (body.dueDate !== undefined && body.dueDate !== before.dueDate) {
      set.dueDate = body.dueDate;
      changes.push({ field: 'dueDate', from: before.dueDate, to: body.dueDate });
    }
    if (body.afterId !== undefined) set.boardOrder = await place(tx, projectId, set.statusId ?? before.status.id, id, { after: body.afterId });
    else if (body.beforeId !== undefined) set.boardOrder = await place(tx, projectId, set.statusId ?? before.status.id, id, { before: body.beforeId });
    if (!changes.length && set.boardOrder === undefined) return news;
    await tx.update(tasks).set({ ...set, updatedAt: new Date() }).where(eq(tasks.id, id));
    // 칸 안에서 자리만 바꾼 것은 이력에 남기지 않는다.
    if (changes.length) await record(tx, { action: 'task.updated', actorId: user.id, projectId, taskId: id, changes });
    return news;
  }

  /** 배정과 완료를 Slack에 알린다. 한 번에 둘 다 바꿨으면 한 글로 보낸다. */
  private announce(user: CurrentUser, task: Task, { assignee, done }: News): void {
    if (assignee && task.assignee) this.pushAssigned(user, task.assignee.id, [task]);
    const actor = plain(user.name);
    this.slack.notify(task.project.id, (project) => [
      ...(assignee ? [`${actor} 님이 ${plain(assignee)} 님에게 업무를 배정했습니다`] : []),
      ...(done ? [`${actor} 님이 업무를 완료했습니다`] : []),
      `${this.slack.link(task)} · ${project}`,
    ].join('\n'));
  }

  /** 맡게 된 사람의 기기에 알린다. */
  private pushAssigned(user: CurrentUser, userId: string, list: Task[]): void {
    const [first] = list as [Task];
    const names = [...new Map(list.map(({ project }) => [project.id, project.name])).values()];
    this.push.notify(userId, first.project.id, list.length === 1
      ? { title: `${user.name} 님이 업무를 배정했습니다`, body: `${first.key} ${first.title} · ${first.project.name}`, url: `/tasks/${first.id}` }
      : { title: `${user.name} 님이 업무 ${list.length}개를 배정했습니다`, body: `${first.key} ${first.title} 외 ${list.length - 1}개 · ${names.join(', ')}`, url: '/' });
  }

  /** 한 번에 바꾼 업무는 모아서 알린다. 기기 알림은 사람마다 한 번, Slack은 채널이 프로젝트에 붙어 있어 프로젝트마다 한 번 보낸다. */
  private announceMany(user: CurrentUser, changed: ({ task: Task } & News)[]): void {
    const people = new Map<string, Task[]>();
    const channels = new Map<string, { assignee?: string; list: Task[] }>();
    for (const { task, assignee, done } of changed) {
      if (assignee && task.assignee) {
        people.set(task.assignee.id, [...(people.get(task.assignee.id) ?? []), task]);
        const key = `${task.project.id} ${task.assignee.id}`;
        channels.set(key, { assignee, list: [...(channels.get(key)?.list ?? []), task] });
      }
      if (done) {
        const key = `${task.project.id} done`;
        channels.set(key, { list: [...(channels.get(key)?.list ?? []), task] });
      }
    }
    for (const [userId, list] of people) this.pushAssigned(user, userId, list);
    const actor = plain(user.name);
    for (const { assignee, list } of channels.values()) {
      const count = list.length === 1 ? '업무를' : `업무 ${list.length}개를`;
      const what = assignee ? `${actor} 님이 ${plain(assignee)} 님에게 ${count} 배정했습니다` : `${actor} 님이 ${count} 완료했습니다`;
      this.slack.notify(list[0]!.project.id, (project) => (list.length === 1 ? [what, `${this.slack.link(list[0]!)} · ${project}`] : [
        `${what} · ${project}`,
        ...list.slice(0, NEWS_LIMIT).map((task) => `• ${this.slack.link(task)}`),
        ...(list.length > NEWS_LIMIT ? [`외 ${list.length - NEWS_LIMIT}개`] : []),
      ]).join('\n'));
    }
  }

  /** 휴지통으로 옮긴다. 되돌릴 수 있는 삭제라 개인 토큰으로도 할 수 있다. 되돌리기와 완전 삭제는 화면에서만 한다. */
  @TokenAllowed()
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

  @TokenAllowed()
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
      .where(and(isNull(projects.archivedAt), user.isAdmin ? undefined : isNotNull(projectMembers.role)))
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
