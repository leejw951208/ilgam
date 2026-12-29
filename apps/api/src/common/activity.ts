import type { Activity, Change, Page } from '@ilgam/contract';
import { and, desc, eq, lt, type SQL } from 'drizzle-orm';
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

export async function record(db: Executor, entry: Entry): Promise<void> {
  await db.insert(activityLogs).values({ ...entry, changes: entry.changes ?? [] });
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
