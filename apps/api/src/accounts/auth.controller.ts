import {
  type ChangePasswordBody, changePasswordBody, loginBody, type LoginBody, type Me, type UpdateMeBody, updateMeBody,
} from '@ilgam/contract';
import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Put, Res } from '@nestjs/common';
import argon2 from 'argon2';
import { and, eq, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { record } from '../common/activity.js';
import { ApiError, invalid } from '../common/errors.js';
import { ZodPipe } from '../common/pipes.js';
import { DB, type Db } from '../db/db.js';
import { users } from '../db/schema.js';
import { BeforePasswordChange, Public, TokenAllowed, User } from './auth.guard.js';
import { LoginLimiter } from './login-limiter.js';
import { type CurrentUser, endSessions, SessionService } from './sessions.js';

export const toMe = (user: Me): Me => ({
  id: user.id,
  loginId: user.loginId,
  name: user.name,
  isAdmin: user.isAdmin,
  mustChangePassword: user.mustChangePassword,
  lastProjectId: user.lastProjectId,
});

@Controller()
export class AuthController {
  // 없는 아이디도 같은 시간이 걸리게 해서 아이디가 있는지 드러나지 않게 한다.
  private readonly dummyHash = argon2.hash('no-such-user');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sessions: SessionService,
    private readonly limiter: LoginLimiter,
  ) {}

  @Public()
  @Get('health')
  async health() {
    await this.db.execute('select 1');
    return { ok: true };
  }

  @Public()
  @HttpCode(200)
  @Post('auth/login')
  async login(@Body(new ZodPipe(loginBody)) body: LoginBody, @Res({ passthrough: true }) res: Response): Promise<Me> {
    if (!this.limiter.tryAttempt(body.loginId)) {
      throw new ApiError(429, 'TOO_MANY_ATTEMPTS', '로그인에 여러 번 실패했습니다. 15분 뒤에 다시 시도하세요.');
    }
    const [user] = await this.db.select().from(users).where(and(eq(users.loginId, body.loginId), isNull(users.deactivatedAt)));
    const matches = await argon2.verify(user?.passwordHash ?? (await this.dummyHash), body.password);
    const failed = () => new ApiError(401, 'LOGIN_FAILED', '아이디 또는 비밀번호가 맞지 않습니다.');
    if (!user || !matches) throw failed();
    // 비밀번호를 확인하는 사이 재설정되거나 내보내졌으면 세션을 만들지 않는다.
    const token = await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(users).where(eq(users.id, user.id)).for('update');
      if (current!.passwordHash !== user.passwordHash || current!.deactivatedAt) throw failed();
      return this.sessions.create(tx, user.id);
    });
    this.limiter.clear(body.loginId);
    this.sessions.setCookie(res, token);
    return toMe(user);
  }

  @BeforePasswordChange()
  @HttpCode(204)
  @Post('auth/logout')
  async logout(@User() user: CurrentUser, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.sessions.end(user.sessionId, res);
  }

  @TokenAllowed()
  @BeforePasswordChange()
  @Get('me')
  me(@User() user: CurrentUser): Me {
    return toMe(user);
  }

  @Patch('me')
  async updateMe(@User() user: CurrentUser, @Body(new ZodPipe(updateMeBody)) body: UpdateMeBody): Promise<Me> {
    if (body.name !== user.name) {
      await this.db.transaction(async (tx) => {
        await tx.update(users).set({ name: body.name }).where(eq(users.id, user.id));
        await record(tx, { action: 'user.renamed', actorId: user.id, changes: [{ field: 'name', from: user.name, to: body.name }] });
      });
    }
    return toMe({ ...user, name: body.name });
  }

  @BeforePasswordChange()
  @HttpCode(204)
  @Put('me/password')
  async changePassword(@User() user: CurrentUser, @Body(new ZodPipe(changePasswordBody)) body: ChangePasswordBody): Promise<void> {
    const [row] = await this.db.select().from(users).where(eq(users.id, user.id));
    if (!(await argon2.verify(row!.passwordHash, body.currentPassword))) {
      throw invalid({ currentPassword: '현재 비밀번호가 맞지 않습니다.' });
    }
    if (body.newPassword === body.currentPassword) throw invalid({ newPassword: '지금과 다른 비밀번호를 입력하세요.' });
    const passwordHash = await argon2.hash(body.newPassword);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, user.id));
      await endSessions(tx, user.id, user.sessionId);
    });
  }
}
