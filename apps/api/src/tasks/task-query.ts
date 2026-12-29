import type { Page, Task } from '@ilgam/contract';
import { and, desc, eq, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { CurrentUser } from '../accounts/sessions.js';
import { badCursor, decodeCursor, encodeCursor, PAGE_SIZE } from '../common/cursor.js';
import type { Executor } from '../db/db.js';
import { bundles, projectMembers, projects, projectStatuses, projectTypes, tasks, users } from '../db/schema.js';

const myMembership = alias(projectMembers, 'my_membership');
const assigneeMembership = alias(projectMembers, 'assignee_membership');
const deleter = alias(users, 'deleter');

function select(db: Executor, user: CurrentUser) {
  return db
    .select({
      task: tasks,
      project: { id: projects.id, name: projects.name },
      type: { id: projectTypes.id, name: projectTypes.name, kind: projectTypes.kind },
      status: { id: projectStatuses.id, name: projectStatuses.name, kind: projectStatuses.kind },
      bundleName: bundles.name,
      assigneeName: users.name,
      assigneeRole: assigneeMembership.role,
      deleterName: deleter.name,
      myRole: myMembership.role,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(projectTypes, eq(projectTypes.id, tasks.typeId))
    .innerJoin(projectStatuses, eq(projectStatuses.id, tasks.statusId))
    .leftJoin(bundles, eq(bundles.id, tasks.bundleId))
    .leftJoin(users, eq(users.id, tasks.assigneeId))
    .leftJoin(assigneeMembership, and(eq(assigneeMembership.projectId, tasks.projectId), eq(assigneeMembership.userId, tasks.assigneeId)))
    .leftJoin(deleter, eq(deleter.id, tasks.deletedBy))
    .leftJoin(myMembership, and(eq(myMembership.projectId, tasks.projectId), eq(myMembership.userId, user.id)))
    .$dynamic();
}

type Row = Awaited<ReturnType<typeof select>>[number];

const visible = (user: CurrentUser) => (user.isAdmin ? undefined : or(isNotNull(myMembership.role), eq(projects.isPublic, true)));

const toTask = (user: CurrentUser, { task, project, type, status, bundleName, assigneeName, assigneeRole, deleterName, myRole }: Row): Task => ({
  id: task.id,
  title: task.title,
  description: task.description,
  project,
  type,
  status,
  bundle: task.bundleId ? { id: task.bundleId, name: bundleName! } : null,
  order: task.boardOrder,
  assignee: task.assigneeId ? { id: task.assigneeId, name: assigneeName!, isProjectMember: assigneeRole !== null } : null,
  dueDate: task.dueDate,
  startedAt: task.startedAt?.toISOString() ?? null,
  completedAt: task.completedAt?.toISOString() ?? null,
  createdAt: task.createdAt.toISOString(),
  updatedAt: task.updatedAt.toISOString(),
  deletedAt: task.deletedAt?.toISOString() ?? null,
  deletedBy: task.deletedBy ? { id: task.deletedBy, name: deleterName! } : null,
  canEdit: user.isAdmin || myRole !== null,
});

/** 휴지통에 있는 업무는 찾지 않는다. */
export async function findTask(db: Executor, user: CurrentUser, id: string): Promise<Task | null> {
  const [row] = await select(db, user).where(and(eq(tasks.id, id), visible(user), isNull(tasks.deletedAt)));
  return row ? toTask(user, row) : null;
}

const openCursor = z.tuple([z.iso.date().nullable(), z.iso.datetime(), z.uuid()]);
// 완료 목록과 휴지통이 함께 쓴다.
const timeCursor = z.tuple([z.iso.datetime(), z.uuid()]);

function parse<S extends z.ZodType>(schema: S, cursor: string): z.output<S> {
  const result = schema.safeParse(decodeCursor(cursor));
  if (!result.success) throw badCursor();
  return result.data;
}

/** 마감일이 빠른 순(없으면 뒤), 같으면 최근 등록 순 */
function afterOpen(cursor: string): SQL {
  const [due, createdAt, id] = parse(openCursor, cursor);
  const later = sql`(${tasks.createdAt}, ${tasks.id}) < (${createdAt}::timestamptz, ${id}::uuid)`;
  return due === null
    ? sql`(${tasks.dueDate} is null and ${later})`
    : sql`(${tasks.dueDate} > ${due}::date or ${tasks.dueDate} is null or (${tasks.dueDate} = ${due}::date and ${later}))`;
}

function afterTime(column: typeof tasks.completedAt | typeof tasks.deletedAt, cursor: string): SQL {
  const [at, id] = parse(timeCursor, cursor);
  return sql`(${column}, ${tasks.id}) < (${at}::timestamptz, ${id}::uuid)`;
}

/** 현황판에 놓을 남은 업무 전부. 쪽을 나누지 않고 한 번에, 칸 안에서 놓인 순서대로 준다. */
export async function listBoard(db: Executor, user: CurrentUser, projectId: string): Promise<Task[]> {
  const rows = await select(db, user)
    .where(and(visible(user), eq(tasks.projectId, projectId), isNull(tasks.deletedAt), isNull(tasks.completedAt)))
    .orderBy(tasks.statusId, tasks.boardOrder, desc(tasks.createdAt), desc(tasks.id));
  return rows.map((row) => toTask(user, row));
}

export async function listTasks(
  db: Executor,
  user: CurrentUser,
  query: { projectId?: string; assignee?: 'me'; bundleId?: string; done: boolean; deleted?: boolean; cursor?: string },
): Promise<Page<Task>> {
  const { done, deleted = false, cursor } = query;
  // 휴지통은 최근에 지운 순, 완료 목록은 최근에 끝낸 순이다.
  const recent = deleted ? tasks.deletedAt : done ? tasks.completedAt : null;
  const rows = await select(db, user)
    .where(and(
      visible(user),
      query.projectId ? eq(tasks.projectId, query.projectId) : undefined,
      query.assignee ? eq(tasks.assigneeId, user.id) : undefined,
      query.bundleId === 'none' ? isNull(tasks.bundleId) : query.bundleId ? eq(tasks.bundleId, query.bundleId) : undefined,
      deleted ? isNotNull(tasks.deletedAt) : isNull(tasks.deletedAt),
      deleted ? undefined : done ? isNotNull(tasks.completedAt) : isNull(tasks.completedAt),
      cursor ? (recent ? afterTime(recent, cursor) : afterOpen(cursor)) : undefined,
    ))
    .orderBy(...(recent
      ? [desc(recent), desc(tasks.id)]
      : [sql`${tasks.dueDate} asc nulls last`, desc(tasks.createdAt), desc(tasks.id)]))
    .limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1)?.task;
  return {
    items: page.map((row) => toTask(user, row)),
    nextCursor: rows.length > PAGE_SIZE && last
      ? encodeCursor(deleted ? [last.deletedAt, last.id] : done ? [last.completedAt, last.id] : [last.dueDate, last.createdAt, last.id])
      : null,
  };
}
