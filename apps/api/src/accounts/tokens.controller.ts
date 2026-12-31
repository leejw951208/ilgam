import { type ApiToken, type ApiTokenCreated, createTokenBody, type Page, TOKENS_PER_USER } from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { record } from '../common/activity.js';
import { invalid, notFound, unauthorized } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db } from '../db/db.js';
import { apiTokens, sessions, users } from '../db/schema.js';
import { User } from './auth.guard.js';
import { newToken, hashToken } from './secrets.js';
import type { CurrentUser } from './sessions.js';
import { TOKEN_PREFIX } from './token.service.js';

const view = (row: typeof apiTokens.$inferSelect): ApiToken => ({
  id: row.id, name: row.name, createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

/** 개인 토큰을 만들고 끊는다. 브라우저로 로그인했을 때만 쓸 수 있고, 토큰으로는 토큰을 만들 수 없다. */
@Controller('tokens')
export class TokensController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@User() user: CurrentUser): Promise<Page<ApiToken>> {
    const rows = await this.db.select().from(apiTokens).where(eq(apiTokens.userId, user.id)).orderBy(asc(apiTokens.createdAt), asc(apiTokens.id));
    return { items: rows.map(view), nextCursor: null };
  }

  /** 토큰 값은 이 응답에만 들어 있다. DB에는 해시만 남아 다시 알려 줄 수 없다. */
  @Post()
  async create(@User() user: CurrentUser, @Body(new ZodPipe(createTokenBody)) body: { name: string }): Promise<ApiTokenCreated> {
    const token = TOKEN_PREFIX + newToken();
    return this.db.transaction(async (tx) => {
      // 겹쳐 만들어도 수 한도를 넘지 않게 한 번에 하나씩 처리한다.
      const [owner] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, user.id), isNull(users.deactivatedAt))).for('update');
      // 기다리는 사이에 비밀번호가 바뀌거나 내보내져 로그인이 끊겼으면 만들지 않는다. 만들면 끊기지 않는 토큰이 남는다.
      const [alive] = await tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, user.sessionId));
      if (!owner || !alive) throw unauthorized();
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(apiTokens).where(eq(apiTokens.userId, user.id));
      if (n >= TOKENS_PER_USER) throw invalid({ name: `토큰은 ${TOKENS_PER_USER}개까지 만들 수 있습니다. 쓰지 않는 토큰을 지우세요.` });
      const [row] = await tx.insert(apiTokens).values({ userId: user.id, name: body.name, tokenHash: hashToken(token) }).returning();
      await record(tx, { action: 'token.created', actorId: user.id, changes: [{ field: 'name', from: null, to: body.name }] });
      return { ...view(row!), token };
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      // 남의 토큰은 있는지도 알리지 않는다.
      const [row] = await tx.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id))).returning();
      if (!row) throw notFound();
      await record(tx, { action: 'token.deleted', actorId: user.id, changes: [{ field: 'name', from: row.name, to: null }] });
    });
  }
}
