import type { Activity, Change, Page } from '@ilgam/contract';
import { and, desc, eq, lt, type SQL, sql } from 'drizzle-orm';
import type { Db, Executor } from '../db/db.js';
import { activityLogs, users } from '../db/schema.js';
import { badCursor, PAGE_SIZE } from './cursor.js';

interface Entry {
  action: string;
  actorId: string | null;
  projectId?: string;
  taskId?: string;
  changes?: Change[];
}

/**
 * 프로젝트 이력과 새 소식에 보이는 것: 프로젝트 수준의 변경, 그리고 업무의 삭제·되돌리기·완전 삭제.
 * 지운 업무는 그 업무의 이력을 열 수 없어서 여기에도 보인다. 조건은 schema.ts의 activity_logs_feed 인덱스와 같아야 한다.
 */
export const projectFeed = sql`(${activityLogs.taskId} is null or ${activityLogs.action} in ('task.deleted', 'task.restored', 'task.purged'))`;

export async function record(db: Executor, entry: Entry): Promise<void> {
  await db.insert(activityLogs).values({ ...entry, changes: entry.changes ?? [] });
}

/** 업무 여러 건의 이력을 한꺼번에 남긴다. 한 문장에 넣을 수 있는 값의 수에 한도가 있어 나눠 넣는다. */
export async function recordMany(db: Executor, entries: Entry[]): Promise<void> {
  for (let from = 0; from < entries.length; from += 1000) {
    await db.insert(activityLogs).values(entries.slice(from, from + 1000).map((entry) => ({ ...entry, changes: entry.changes ?? [] })));
  }
}

export async function listActivities(db: Db, where: SQL | undefined, cursor?: string): Promise<Page<Activity>> {
  if (cursor && !/^\d{1,15}$/.test(cursor)) throw badCursor();
  const rows = await db
    .select({ log: activityLogs, actorName: users.name })
    .from(activityLogs)
    .leftJoin(users, eq(users.id, activityLogs.actorId))
    .where(and(where, cursor ? lt(activityLogs.id, Number(cursor)) : undefined))
    .orderBy(desc(activityLogs.id))
    .limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  return {
    items: page.map(({ log, actorName }) => ({
      id: String(log.id),
      action: log.action,
      actor: log.actorId && actorName ? { id: log.actorId, name: actorName } : null,
      changes: log.changes,
      createdAt: log.createdAt.toISOString(),
    })),
    nextCursor: rows.length > PAGE_SIZE ? String(page.at(-1)!.log.id) : null,
  };
}
