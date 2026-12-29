import type { Page, Task } from '@ilgam/contract';
import { and, desc, eq, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { CurrentUser } from '../accounts/sessions.js';
import { badCursor, decodeCursor, encodeCursor, PAGE_SIZE } from '../common/cursor.js';
import type { Executor } from '../db/db.js';
import { projectMembers, projects, projectStatuses, projectTypes, tasks, users } from '../db/schema.js';

const myMembership = alias(projectMembers, 'my_membership');
const assigneeMembership = alias(projectMembers, 'assignee_membership');

function select(db: Executor, user: CurrentUser) {
  return db
    .select({
      task: tasks,
      project: { id: projects.id, name: projects.name },
      type: { id: projectTypes.id, name: projectTypes.name, kind: projectTypes.kind },
      status: { id: projectStatuses.id, name: projectStatuses.name, kind: projectStatuses.kind },
      assigneeName: users.name,
      assigneeRole: assigneeMembership.role,
      myRole: myMembership.role,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(projectTypes, eq(projectTypes.id, tasks.typeId))
    .innerJoin(projectStatuses, eq(projectStatuses.id, tasks.statusId))
    .leftJoin(users, eq(users.id, tasks.assigneeId))
    .leftJoin(assigneeMembership, and(eq(assigneeMembership.projectId, tasks.projectId), eq(assigneeMembership.userId, tasks.assigneeId)))
    .leftJoin(myMembership, and(eq(myMembership.projectId, tasks.projectId), eq(myMembership.userId, user.id)))
    .$dynamic();
}

type Row = Awaited<ReturnType<typeof select>>[number];

const visible = (user: CurrentUser) => (user.isAdmin ? undefined : or(isNotNull(myMembership.role), eq(projects.isPublic, true)));

const toTask = (user: CurrentUser, { task, project, type, status, assigneeName, assigneeRole, myRole }: Row): Task => ({
  id: task.id,
  title: task.title,
  description: task.description,
  project,
  type,
  status,
  assignee: task.assigneeId ? { id: task.assigneeId, name: assigneeName!, isProjectMember: assigneeRole !== null } : null,
  dueDate: task.dueDate,
  startedAt: task.startedAt?.toISOString() ?? null,
  completedAt: task.completedAt?.toISOString() ?? null,
  createdAt: task.createdAt.toISOString(),
  updatedAt: task.updatedAt.toISOString(),
  canEdit: user.isAdmin || myRole !== null,
});

export async function findTask(db: Executor, user: CurrentUser, id: string): Promise<Task | null> {
  const [row] = await select(db, user).where(and(eq(tasks.id, id), visible(user)));
  return row ? toTask(user, row) : null;
}

const openCursor = z.tuple([z.iso.date().nullable(), z.iso.datetime(), z.uuid()]);
const doneCursor = z.tuple([z.iso.datetime(), z.uuid()]);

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

function afterDone(cursor: string): SQL {
  const [completedAt, id] = parse(doneCursor, cursor);
  return sql`(${tasks.completedAt}, ${tasks.id}) < (${completedAt}::timestamptz, ${id}::uuid)`;
}

export async function listTasks(
  db: Executor,
  user: CurrentUser,
  query: { projectId?: string; assignee?: 'me'; done: boolean; cursor?: string },
): Promise<Page<Task>> {
  const { done, cursor } = query;
  const rows = await select(db, user)
    .where(and(
      visible(user),
      query.projectId ? eq(tasks.projectId, query.projectId) : undefined,
      query.assignee ? eq(tasks.assigneeId, user.id) : undefined,
      done ? isNotNull(tasks.completedAt) : isNull(tasks.completedAt),
      cursor ? (done ? afterDone(cursor) : afterOpen(cursor)) : undefined,
    ))
    .orderBy(...(done
      ? [desc(tasks.completedAt), desc(tasks.id)]
      : [sql`${tasks.dueDate} asc nulls last`, desc(tasks.createdAt), desc(tasks.id)]))
    .limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1)?.task;
  return {
    items: page.map((row) => toTask(user, row)),
    nextCursor: rows.length > PAGE_SIZE && last
      ? encodeCursor(done ? [last.completedAt, last.id] : [last.dueDate, last.createdAt, last.id])
      : null,
  };
}
