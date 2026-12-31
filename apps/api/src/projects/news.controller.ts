import { type Activity, cursorQuery, type Page, type Unread } from '@ilgam/contract';
import { Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { and, count, desc, eq, gt, isNotNull, isNull, lt, max, ne, or, sql } from 'drizzle-orm';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { projectFeed } from '../common/activity.js';
import { badCursor, PAGE_SIZE } from '../common/cursor.js';
import { ZodPipe } from '../common/pipes.js';
import { DB, type Db } from '../db/db.js';
import { activityLogs, projectMembers, projects, users } from '../db/schema.js';

/** 새 소식 수는 여기까지만 센다. 화면에는 "9+"처럼 줄여 보이므로 더 셀 필요가 없다. */
const COUNT_LIMIT = 100;

/** 새 소식: 내가 볼 수 있는 모든 프로젝트의 이력을 한데 모은 것 */
@Controller('news')
export class NewsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@User() user: CurrentUser, @Query(new ZodPipe(cursorQuery)) query: { cursor?: string }): Promise<Page<Activity>> {
    if (query.cursor && !/^\d{1,15}$/.test(query.cursor)) throw badCursor();
    const rows = await this.feed(user)
      .where(and(this.visible(user), query.cursor ? lt(activityLogs.id, Number(query.cursor)) : undefined))
      .orderBy(desc(activityLogs.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    return {
      items: page.map(({ log, actorName, project }) => ({
        id: String(log.id),
        action: log.action,
        actor: log.actorId && actorName ? { id: log.actorId, name: actorName } : null,
        changes: log.changes,
        createdAt: log.createdAt.toISOString(),
        project,
      })),
      nextCursor: rows.length > PAGE_SIZE ? String(page.at(-1)!.log.id) : null,
    };
  }

  /** 마지막으로 확인한 뒤 다른 사람이 바꾼 것의 수. 내가 바꾼 것은 세지 않는다. */
  @Get('unread')
  async unread(@User() user: CurrentUser): Promise<Unread> {
    const seenId = await this.seenId(user);
    const recent = this.db
      .select({ id: activityLogs.id }).from(activityLogs)
      .innerJoin(projects, eq(projects.id, activityLogs.projectId))
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
      .where(and(this.visible(user), gt(activityLogs.id, seenId), or(isNull(activityLogs.actorId), ne(activityLogs.actorId, user.id))))
      .limit(COUNT_LIMIT)
      .as('recent');
    const [row] = await this.db.select({ n: count() }).from(recent);
    return { count: row!.n, seenId };
  }

  /** 지금까지의 소식을 확인한 것으로 적어 둔다. 여러 창에서 겹쳐 불러도 뒤로 돌아가지 않는다. */
  @Post('seen')
  @HttpCode(204)
  async seen(@User() user: CurrentUser): Promise<void> {
    const [last] = await this.db
      .select({ id: max(activityLogs.id) }).from(activityLogs)
      .innerJoin(projects, eq(projects.id, activityLogs.projectId))
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
      .where(this.visible(user));
    if (last?.id == null) return;
    await this.db.update(users).set({ seenActivityId: sql`greatest(${users.seenActivityId}, ${last.id})` }).where(eq(users.id, user.id));
  }

  private feed(user: CurrentUser) {
    return this.db
      .select({ log: activityLogs, actorName: users.name, project: { id: projects.id, name: projects.name } })
      .from(activityLogs)
      .innerJoin(projects, eq(projects.id, activityLogs.projectId))
      .leftJoin(users, eq(users.id, activityLogs.actorId))
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
      .$dynamic();
  }

  /** 프로젝트 이력에 보이는 것 가운데, 내가 볼 수 있는 프로젝트의 것 */
  private visible(user: CurrentUser) {
    return and(projectFeed, isNull(projects.archivedAt), user.isAdmin ? undefined : or(isNotNull(projectMembers.role), eq(projects.isPublic, true)));
  }

  private async seenId(user: CurrentUser): Promise<number> {
    const [row] = await this.db.select({ seenId: users.seenActivityId }).from(users).where(eq(users.id, user.id));
    return row?.seenId ?? 0;
  }
}
