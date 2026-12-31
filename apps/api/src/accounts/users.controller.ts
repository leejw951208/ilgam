import {
  acceptInviteBody, acceptResetBody, type Activity, createInviteBody, type CreateInviteBody, cursorQuery,
  type Invite, type LinkCreated, type LinkInfo, type Me, type Page, type UserProject, type User as UserView,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import argon2 from 'argon2';
import { and, asc, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { listActivities, record } from '../common/activity.js';
import { ApiError, forbidden, invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { CONFIG, type Config } from '../config.js';
import { DB, type Db, type Executor, isUniqueViolation } from '../db/db.js';
import { accountLinks, activityLogs, projectMembers, projects, users } from '../db/schema.js';
import { toMe } from './auth.controller.js';
import { Public, User } from './auth.guard.js';
import { hashToken, newToken } from './secrets.js';
import { type CurrentUser, endSessions, SessionService } from './sessions.js';

const DAY = 86_400_000;
const requireAdmin = (user: CurrentUser) => {
  if (!user.isAdmin) throw forbidden();
};

@Controller()
export class UsersController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly sessions: SessionService,
  ) {}

  @Get('users')
  async list(@User() user: CurrentUser): Promise<Page<UserView>> {
    if (!user.isAdmin) {
      const [managed] = await this.db
        .select({ id: projectMembers.projectId })
        .from(projectMembers)
        .innerJoin(projects, eq(projects.id, projectMembers.projectId))
        .where(and(eq(projectMembers.userId, user.id), eq(projectMembers.role, 'manager'), isNull(projects.archivedAt)))
        .limit(1);
      if (!managed) throw forbidden();
    }
    const rows = await this.db.select().from(users).where(isNull(users.deactivatedAt)).orderBy(asc(users.createdAt));
    return {
      items: rows.map((u) => ({ id: u.id, loginId: u.loginId, name: u.name, isAdmin: u.isAdmin, createdAt: u.createdAt.toISOString() })),
      nextCursor: null,
    };
  }

  /** 멤버 한 사람에게 지정된 프로젝트와 역할. 보관하지 않은 모든 프로젝트를 만든 순으로 주고, 속하지 않은 프로젝트는 role이 null이다. */
  @Get('users/:id/projects')
  async projectsOf(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<Page<UserProject>> {
    requireAdmin(user);
    const [target] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.id, id), isNull(users.deactivatedAt)));
    if (!target) throw notFound();
    const rows = await this.db
      .select({ id: projects.id, name: projects.name, isPublic: projects.isPublic, role: projectMembers.role })
      .from(projects)
      .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, id)))
      .where(isNull(projects.archivedAt))
      .orderBy(asc(projects.createdAt), asc(projects.id));
    return { items: rows, nextCursor: null };
  }

  @HttpCode(204)
  @Delete('users/:id')
  async remove(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    requireAdmin(user);
    if (id === user.id) throw forbidden('자신은 내보낼 수 없습니다.');
    await this.db.transaction(async (tx) => {
      const target = await this.activeUser(tx, id);
      await tx.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, id));
      await endSessions(tx, id);
      await tx.delete(accountLinks).where(eq(accountLinks.userId, id));
      const left = await tx.delete(projectMembers).where(eq(projectMembers.userId, id)).returning();
      const changes = [{ field: 'member', from: target.name, to: null }];
      for (const { projectId } of left) await record(tx, { action: 'project.member_removed', actorId: user.id, projectId, changes });
      await record(tx, { action: 'user.removed', actorId: user.id, changes });
    });
  }

  @Post('users/:id/reset-link')
  async createResetLink(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<LinkCreated> {
    requireAdmin(user);
    return this.db.transaction(async (tx) => {
      const target = await this.activeUser(tx, id);
      await tx.delete(accountLinks).where(and(eq(accountLinks.userId, id), isNull(accountLinks.usedAt)));
      await record(tx, { action: 'reset.created', actorId: user.id, changes: [{ field: 'user', from: null, to: target.name }] });
      return this.createLink(tx, { kind: 'reset', userId: id, createdBy: user.id, expiresAt: new Date(Date.now() + DAY) });
    });
  }

  @Get('invites')
  async invites(@User() user: CurrentUser): Promise<Page<Invite>> {
    requireAdmin(user);
    const [links, allProjects] = await Promise.all([
      this.db
        .select()
        .from(accountLinks)
        .where(and(eq(accountLinks.kind, 'invite'), isNull(accountLinks.usedAt), gt(accountLinks.expiresAt, new Date())))
        .orderBy(desc(accountLinks.createdAt)),
      this.db.select({ id: projects.id, name: projects.name }).from(projects).where(isNull(projects.archivedAt)),
    ]);
    return {
      items: links.map((link) => ({
        id: link.id,
        createdAt: link.createdAt.toISOString(),
        expiresAt: link.expiresAt.toISOString(),
        projects: allProjects.filter((p) => link.projectIds.includes(p.id)),
      })),
      nextCursor: null,
    };
  }

  @Post('invites')
  async createInvite(@User() user: CurrentUser, @Body(new ZodPipe(createInviteBody)) body: CreateInviteBody): Promise<LinkCreated> {
    requireAdmin(user);
    const projectIds = [...new Set(body.projectIds)];
    return this.db.transaction(async (tx) => {
      const found = projectIds.length ? await tx.select({ name: projects.name }).from(projects).where(and(inArray(projects.id, projectIds), isNull(projects.archivedAt))) : [];
      if (found.length !== projectIds.length) throw invalid({ projectIds: '없는 프로젝트가 있습니다.' });
      await record(tx, { action: 'invite.created', actorId: user.id, changes: found.map((p) => ({ field: 'project', from: null, to: p.name })) });
      return this.createLink(tx, { kind: 'invite', projectIds, createdBy: user.id, expiresAt: new Date(Date.now() + 7 * DAY) });
    });
  }

  @HttpCode(204)
  @Delete('invites/:id')
  async cancelInvite(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    requireAdmin(user);
    await this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(accountLinks)
        .where(and(eq(accountLinks.id, id), eq(accountLinks.kind, 'invite'), isNull(accountLinks.usedAt)))
        .returning();
      if (!deleted.length) throw notFound();
      await record(tx, { action: 'invite.canceled', actorId: user.id });
    });
  }

  @Get('activities')
  activities(@User() user: CurrentUser, @Query(new ZodPipe(cursorQuery)) query: { cursor?: string }): Promise<Page<Activity>> {
    requireAdmin(user);
    return listActivities(this.db, isNull(activityLogs.projectId), query.cursor);
  }

  @Public()
  @Get('links/:token')
  async link(@Param('token') token: string): Promise<LinkInfo> {
    const link = await this.usableLink(this.db, token);
    const [target] = link.userId ? await this.db.select().from(users).where(eq(users.id, link.userId)) : [];
    return { kind: link.kind, expiresAt: link.expiresAt.toISOString(), loginId: target?.loginId ?? null };
  }

  @Public()
  @Post('links/:token')
  async acceptLink(@Param('token') token: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Me> {
    const { userId } = await this.usableLink(this.db, token);
    const { me, session } = userId ? await this.acceptReset(token, userId, body) : await this.acceptInvite(token, body);
    this.sessions.setCookie(res, session);
    return me;
  }

  private async acceptInvite(token: string, input: unknown): Promise<{ me: Me; session: string }> {
    const body = new ZodPipe(acceptInviteBody).transform(input);
    const passwordHash = await argon2.hash(body.password);
    try {
      return await this.db.transaction(async (tx) => {
        const link = await this.useLink(tx, token);
        const [user] = await tx.insert(users).values({ loginId: body.loginId, name: body.name, passwordHash }).returning();
        await record(tx, { action: 'user.joined', actorId: user!.id });
        // 초대한 뒤에 보관한 프로젝트에는 넣지 않는다. 관리자의 초대 목록에도 그 프로젝트는 보이지 않는다.
        const open = link.projectIds.length
          ? await tx.select({ id: projects.id }).from(projects).where(and(inArray(projects.id, link.projectIds), isNull(projects.archivedAt))).for('key share')
          : [];
        for (const { id: projectId } of open) {
          await tx.insert(projectMembers).values({ projectId, userId: user!.id, role: 'member' });
          await record(tx, {
            action: 'project.member_added', actorId: user!.id, projectId, changes: [{ field: 'member', from: null, to: user!.name }],
          });
        }
        return { me: toMe(user!), session: await this.sessions.create(tx, user!.id) };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError(409, 'CONFLICT', '이미 쓰고 있는 아이디입니다.');
      throw error;
    }
  }

  private async acceptReset(token: string, userId: string, input: unknown): Promise<{ me: Me; session: string }> {
    const body = new ZodPipe(acceptResetBody).transform(input);
    const passwordHash = await argon2.hash(body.password);
    return this.db.transaction(async (tx) => {
      // 링크 재발급, 내보내기와 같은 순서(사용자 → 링크)로 잠가 교착을 막는다.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      await this.useLink(tx, token);
      const [user] = await tx.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, userId)).returning();
      await endSessions(tx, user!.id);
      await record(tx, { action: 'password.reset', actorId: user!.id, changes: [{ field: 'user', from: null, to: user!.name }] });
      return { me: toMe(user!), session: await this.sessions.create(tx, user!.id) };
    });
  }

  private async usableLink(db: Executor, token: string, lock = false) {
    const query = db.select().from(accountLinks).where(eq(accountLinks.tokenHash, hashToken(token)));
    const [link] = lock ? await query.for('update') : await query;
    if (!link) throw notFound();
    if (link.usedAt || link.expiresAt <= new Date()) throw new ApiError(410, 'LINK_EXPIRED', '이미 썼거나 기한이 지난 링크입니다.');
    return link;
  }

  /** 행을 잠근 뒤 확인하므로 같은 링크를 동시에 제출해도 한 번만 통과한다. */
  private async useLink(db: Executor, token: string) {
    const link = await this.usableLink(db, token, true);
    await db.update(accountLinks).set({ usedAt: new Date() }).where(eq(accountLinks.id, link.id));
    return link;
  }

  private async createLink(db: Executor, values: Omit<typeof accountLinks.$inferInsert, 'tokenHash'>): Promise<LinkCreated> {
    const token = newToken();
    await db.insert(accountLinks).values({ ...values, tokenHash: hashToken(token) });
    return { url: `${this.config.appUrl.origin}/links/${token}`, expiresAt: values.expiresAt.toISOString() };
  }

  private async activeUser(db: Executor, id: string) {
    const [user] = await db.select().from(users).where(and(eq(users.id, id), isNull(users.deactivatedAt))).for('update');
    if (!user) throw notFound();
    return user;
  }
}
