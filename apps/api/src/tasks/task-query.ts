import { type BoardSummary, type DueRange, type MyCounts, type Page, type StatusKind, type Task, TASK_KEY, weekEnd } from '@ilgam/contract';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { CurrentUser } from '../accounts/sessions.js';
import { badCursor, cursorTime, decodeCursor, encodeCursor, notYearZero, PAGE_SIZE } from '../common/cursor.js';
import { seoulClock } from '../projects/slack.service.js';
import type { Executor } from '../db/db.js';
import { bundles, comments, taskFiles, projectMembers, projects, projectStatuses, projectTypes, tasks, users } from '../db/schema.js';

const myMembership = alias(projectMembers, 'my_membership');
const assigneeMembership = alias(projectMembers, 'assignee_membership');
const deleter = alias(users, 'deleter');

function select(db: Executor, user: CurrentUser) {
  return db
    .select({
      task: tasks,
      project: { id: projects.id, name: projects.name, key: projects.key },
      type: { id: projectTypes.id, name: projectTypes.name, kind: projectTypes.kind },
      status: { id: projectStatuses.id, name: projectStatuses.name, kind: projectStatuses.kind },
      bundleName: bundles.name,
      assigneeName: users.name,
      assigneeRole: assigneeMembership.role,
      deleterName: deleter.name,
      myRole: myMembership.role,
      commentCount: sql<number>`(select count(*)::int from ${comments} where ${comments.taskId} = ${tasks.id})`,
      fileCount: sql<number>`(select count(*)::int from ${taskFiles} where ${taskFiles.taskId} = ${tasks.id})`,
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

/** 보관한 프로젝트의 업무는 누구에게도 보이지 않는다. */
const visible = (user: CurrentUser) => and(isNull(projects.archivedAt), user.isAdmin ? undefined : or(isNotNull(myMembership.role), eq(projects.isPublic, true)));

const toTask = (user: CurrentUser, { task, project, type, status, bundleName, assigneeName, assigneeRole, deleterName, myRole, commentCount, fileCount }: Row): Task => ({
  id: task.id,
  key: `${project.key}-${task.number}`,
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
  commentCount,
  fileCount,
  canEdit: user.isAdmin || myRole !== null,
});

/**
 * 업무 번호(WEB-12)가 가리키는 업무를 고르는 조건. 번호 모양이 아니면 null. 키의 대소문자는 가리지 않는다.
 * 번호를 먼저 id로 바꿔 업무의 id로 고른다. 그래야 검색에서 글자 조건과 or로 묶여도 글자 인덱스와 id 인덱스를 함께 쓴다.
 */
export function byTaskKey(ref: string): SQL | null {
  const found = TASK_KEY.exec(ref);
  if (!found) return null;
  return sql`${tasks.id} = (select t.id from ${tasks} t inner join ${projects} p on p.id = t.project_id where p.key = ${found[1]!.toUpperCase()} and t.number = ${Number(found[2])})`;
}

/** id나 업무 번호(WEB-12)로 찾는다. 휴지통에 있는 업무는 찾지 않는다. */
export async function findTask(db: Executor, user: CurrentUser, ref: string): Promise<Task | null> {
  const [row] = await select(db, user).where(and(byTaskKey(ref) ?? eq(tasks.id, ref), visible(user), isNull(tasks.deletedAt)));
  return row ? toTask(user, row) : null;
}

/** 여러 업무를 한꺼번에 읽는다. 볼 수 없거나 휴지통에 있는 업무는 빠진다. */
export async function findTasks(db: Executor, user: CurrentUser, ids: string[]): Promise<Task[]> {
  if (!ids.length) return [];
  const rows = await select(db, user).where(and(inArray(tasks.id, ids), visible(user), isNull(tasks.deletedAt)));
  return rows.map((row) => toTask(user, row));
}

/** 마감일이 그 범위에 드는 업무. 개수와 목록이 어긋나지 않게 함께 쓴다. */
function dueIn(range: DueRange, now: Date): SQL {
  const { today } = seoulClock(now);
  if (range === 'late') return sql`${tasks.dueDate} < ${today}::date`;
  if (range === 'today') return sql`${tasks.dueDate} = ${today}::date`;
  return sql`(${tasks.dueDate} > ${today}::date and ${tasks.dueDate} <= ${weekEnd(today)}::date)`;
}

/** 내가 맡은 남은 업무를 마감별로 센다. 내 업무 목록과 같은 업무를 센다. */
export async function countMine(db: Executor, user: CurrentUser, now = new Date()): Promise<MyCounts> {
  const within = (range: DueRange) => sql<number>`(count(*) filter (where ${dueIn(range, now)}))::int`;
  const [row] = await db
    .select({ all: count(), late: within('late'), today: within('today'), week: within('week') })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(myMembership, and(eq(myMembership.projectId, tasks.projectId), eq(myMembership.userId, user.id)))
    .where(and(visible(user), eq(tasks.assigneeId, user.id), isNull(tasks.completedAt), isNull(tasks.deletedAt)));
  return row!;
}

const openCursor = z.tuple([z.iso.date().refine(notYearZero).nullable(), cursorTime, z.uuid()]);
// 완료 목록, 휴지통, 검색이 함께 쓴다.
const timeCursor = z.tuple([cursorTime, z.uuid()]);
const boardCursor = z.tuple([z.number(), cursorTime, z.uuid()]);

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

function afterTime(column: typeof tasks.completedAt | typeof tasks.deletedAt | typeof tasks.createdAt, cursor: string): SQL {
  const [at, id] = parse(timeCursor, cursor);
  return sql`(${column}, ${tasks.id}) < (${at}::timestamptz, ${id}::uuid)`;
}

/** 현황판과 목록을 거르는 조건. none은 묶음에 넣지 않았거나 담당자가 없는 업무다. */
export interface TaskFilter { bundleId?: string; assigneeId?: string; typeIds?: string[] }

const matching = ({ bundleId, assigneeId, typeIds }: TaskFilter) => and(
  bundleId === 'none' ? isNull(tasks.bundleId) : bundleId ? eq(tasks.bundleId, bundleId) : undefined,
  assigneeId === 'none' ? isNull(tasks.assigneeId) : assigneeId ? eq(tasks.assigneeId, assigneeId) : undefined,
  typeIds?.length ? inArray(tasks.typeId, typeIds) : undefined,
);

/**
 * 현황판의 칸별, 사람별, 묶음별, 유형별 업무 수. 업무를 한 번만 훑어 (상태, 담당자, 유형, 묶음)별로 센 뒤 나눠 담는다.
 * 사람별 수는 담당자 조건을, 묶음별 수는 묶음 조건을, 유형별 수는 유형 조건을 빼고 센다(고르기 전에 몇 건인지 보이려고).
 */
export async function boardSummary(db: Executor, projectId: string, filter: TaskFilter): Promise<BoardSummary> {
  const rows = await db
    .select({ statusId: tasks.statusId, assigneeId: tasks.assigneeId, typeId: tasks.typeId, bundleId: tasks.bundleId, n: count() })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.deletedAt)))
    .groupBy(tasks.statusId, tasks.assigneeId, tasks.typeId, tasks.bundleId);
  const columns = new Map<string, number>();
  const people = new Map<string, { assigneeId: string | null; statusId: string; count: number }>();
  const inBundles = new Map<string, { bundleId: string | null; statusId: string; count: number }>();
  const types = new Map<string, { typeId: string; count: number; total: number }>();
  for (const row of rows) {
    const byWho = !filter.assigneeId || (filter.assigneeId === 'none' ? row.assigneeId === null : row.assigneeId === filter.assigneeId);
    const byType = !filter.typeIds?.length || filter.typeIds.includes(row.typeId);
    const byBundle = !filter.bundleId || (filter.bundleId === 'none' ? row.bundleId === null : row.bundleId === filter.bundleId);
    const type = types.get(row.typeId) ?? { typeId: row.typeId, count: 0, total: 0 };
    types.set(row.typeId, type);
    type.total += row.n;
    if (byWho && byType) {
      const key = `${row.bundleId} ${row.statusId}`;
      const bundle = inBundles.get(key) ?? { bundleId: row.bundleId, statusId: row.statusId, count: 0 };
      inBundles.set(key, bundle);
      bundle.count += row.n;
    }
    if (!byBundle) continue;
    if (byWho) type.count += row.n;
    if (byType) {
      const key = `${row.assigneeId} ${row.statusId}`;
      const person = people.get(key) ?? { assigneeId: row.assigneeId, statusId: row.statusId, count: 0 };
      people.set(key, person);
      person.count += row.n;
    }
    if (byWho && byType) columns.set(row.statusId, (columns.get(row.statusId) ?? 0) + row.n);
  }
  return {
    columns: [...columns].map(([statusId, n]) => ({ statusId, count: n })),
    people: [...people.values()],
    bundles: [...inBundles.values()],
    types: [...types.values()],
  };
}

/** 현황판 칸 안의 순서: 자리 값이 작은 것부터, 같으면 최근 등록 순 */
function afterBoard(cursor: string): SQL {
  const [order, createdAt, id] = parse(boardCursor, cursor);
  // 자리 값의 범위를 먼저 걸어 (프로젝트, 상태, 자리 값) 인덱스에서 이어지는 자리부터 읽게 한다.
  return sql`${tasks.boardOrder} >= ${order} and (${tasks.boardOrder} > ${order} or (${tasks.createdAt}, ${tasks.id}) < (${createdAt}::timestamptz, ${id}::uuid))`;
}

export interface TaskListQuery extends TaskFilter {
  projectId?: string;
  assignee?: 'me';
  due?: DueRange;
  /** 현황판의 한 칸. 있으면 done은 보지 않는다. */
  column?: { id: string; kind: StatusKind };
  done: boolean;
  deleted?: boolean;
  cursor?: string;
}

export async function listTasks(
  db: Executor,
  user: CurrentUser,
  query: TaskListQuery,
): Promise<Page<Task>> {
  const { deleted = false, cursor, column } = query;
  // 칸을 고르면 그 칸의 종류가 완료인지에 따라 정해진다.
  const done = column ? column.kind === 'done' : query.done;
  // 휴지통은 최근에 지운 순, 완료한 업무는 최근에 끝낸 순이다.
  const recent = deleted ? tasks.deletedAt : done ? tasks.completedAt : null;
  // 완료가 아닌 칸은 놓인 순서, 그 밖의 남은 업무는 마감일 순이다.
  const placed = !!column && !recent;
  const rows = await select(db, user)
    .where(and(
      visible(user),
      query.projectId ? eq(tasks.projectId, query.projectId) : undefined,
      query.assignee ? eq(tasks.assigneeId, user.id) : undefined,
      query.due ? dueIn(query.due, new Date()) : undefined,
      matching(query),
      column ? eq(tasks.statusId, column.id) : undefined,
      deleted ? isNotNull(tasks.deletedAt) : isNull(tasks.deletedAt),
      deleted || column ? undefined : done ? isNotNull(tasks.completedAt) : isNull(tasks.completedAt),
      cursor ? (recent ? afterTime(recent, cursor) : placed ? afterBoard(cursor) : afterOpen(cursor)) : undefined,
    ))
    .orderBy(...(recent
      ? [desc(recent), desc(tasks.id)]
      : placed ? [asc(tasks.boardOrder), desc(tasks.createdAt), desc(tasks.id)]
      : [sql`${tasks.dueDate} asc nulls last`, desc(tasks.createdAt), desc(tasks.id)]))
    .limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1)?.task;
  return {
    items: page.map((row) => toTask(user, row)),
    nextCursor: rows.length > PAGE_SIZE && last
      ? encodeCursor(deleted ? [last.deletedAt, last.id] : done ? [last.completedAt, last.id]
        : placed ? [last.boardOrder, last.createdAt, last.id] : [last.dueDate, last.createdAt, last.id])
      : null,
  };
}

export interface TaskSearch extends TaskFilter {
  q?: string;
  projectId?: string;
  state?: 'open' | 'done';
  cursor?: string;
}

/** 낱말이 든 글을 찾는 조건. %와 _는 글자 그대로 찾는다. */
const containing = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`;

/** 볼 수 있는 프로젝트에서 제목이나 설명에 낱말이 모두 든 업무를 최근에 등록한 순으로 찾는다. 낱말이 업무 번호(WEB-12)면 그 번호의 업무도 맞는 것으로 본다. 휴지통의 업무는 찾지 않는다. */
export async function searchTasks(db: Executor, user: CurrentUser, query: TaskSearch): Promise<Page<Task>> {
  const words = [...new Set(query.q?.split(/\s+/).filter(Boolean))];
  const rows = await select(db, user)
    .where(and(
      visible(user),
      isNull(tasks.deletedAt),
      query.projectId ? eq(tasks.projectId, query.projectId) : undefined,
      matching(query),
      query.state === 'open' ? isNull(tasks.completedAt) : query.state === 'done' ? isNotNull(tasks.completedAt) : undefined,
      ...words.map((word) => or(ilike(tasks.title, containing(word)), ilike(tasks.description, containing(word)), byTaskKey(word) ?? undefined)),
      query.cursor ? afterTime(tasks.createdAt, query.cursor) : undefined,
    ))
    .orderBy(desc(tasks.createdAt), desc(tasks.id))
    .limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1)?.task;
  return {
    items: page.map((row) => toTask(user, row)),
    nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor([last.createdAt, last.id]) : null,
  };
}
