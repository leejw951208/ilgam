import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { apiTokens, users } from '../db/schema.js';
import { hashToken } from './secrets.js';
import type { CurrentUser } from './sessions.js';

/** 개인 토큰은 이 말로 시작한다. 요청의 Authorization 헤더가 일감의 토큰인지 알아보는 데 쓴다. */
export const TOKEN_PREFIX = 'ilgam_';

@Injectable()
export class TokenService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** 토큰의 주인. 없는 토큰이거나 주인이 내보내졌으면 null */
  async find(token: string): Promise<CurrentUser | null> {
    const [row] = await this.db
      .select({ user: users, tokenId: apiTokens.id })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(users.deactivatedAt)));
    if (!row) return null;
    // 요청마다 쓰지 않도록 1분에 한 번만 마지막으로 쓴 때를 적는다.
    await this.db.update(apiTokens).set({ lastUsedAt: new Date() })
      .where(and(eq(apiTokens.id, row.tokenId), or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, sql`now() - interval '1 minute'`))));
    const { id, loginId, name, isAdmin, mustChangePassword, lastProjectId } = row.user;
    return { id, loginId, name, isAdmin, mustChangePassword, lastProjectId, sessionId: '' };
  }
}
