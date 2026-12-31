import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Response } from 'express';
import { CONFIG, type Config } from '../config.js';
import { DB, type Db, type Executor } from '../db/db.js';
import { apiTokens, sessions, users } from '../db/schema.js';
import { hashToken, newToken } from './secrets.js';

export const SESSION_COOKIE = 'ilgam_session';
const DAY = 86_400_000;
const LIFETIME = 30 * DAY;

export interface CurrentUser {
  id: string;
  loginId: string;
  name: string;
  isAdmin: boolean;
  mustChangePassword: boolean;
  lastProjectId: string | null;
  /** 브라우저 로그인의 세션. 개인 토큰으로 온 요청에는 없다(빈 문자열). */
  sessionId: string;
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** 쿠키는 저장이 끝난 뒤 setCookie로 보낸다. */
  async create(db: Executor, userId: string): Promise<string> {
    const token = newToken();
    await db.insert(sessions).values({ userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LIFETIME) });
    return token;
  }

  async find(token: string, res: Response): Promise<CurrentUser | null> {
    const [row] = await this.db
      .select({ user: users, session: sessions })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), isNull(users.deactivatedAt)));
    if (!row) return null;
    // 요청마다 쓰지 않도록 하루 이상 지났을 때만 늘린다.
    if (row.session.expiresAt.getTime() < Date.now() + LIFETIME - DAY) {
      await this.db.update(sessions).set({ expiresAt: new Date(Date.now() + LIFETIME) }).where(eq(sessions.id, row.session.id));
      this.setCookie(res, token);
    }
    const { id, loginId, name, isAdmin, mustChangePassword, lastProjectId } = row.user;
    return { id, loginId, name, isAdmin, mustChangePassword, lastProjectId, sessionId: row.session.id };
  }

  async end(sessionId: string, res: Response): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  setCookie(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.appUrl.protocol === 'https:',
      path: '/',
      maxAge: LIFETIME,
    });
  }
}

/** 그 사람의 로그인을 모두 끊는다. 개인 토큰도 함께 끊는다. exceptSessionId는 지금 쓰는 브라우저의 로그인이라 남긴다. */
export async function endSessions(db: Executor, userId: string, exceptSessionId?: string): Promise<void> {
  await db.delete(sessions).where(and(eq(sessions.userId, userId), exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined));
  await db.delete(apiTokens).where(eq(apiTokens.userId, userId));
}
