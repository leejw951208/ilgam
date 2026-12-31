import argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/accounts/login-limiter.js';
import { resetAdminPassword } from '../src/accounts/reset-admin.js';
import { SetupService } from '../src/accounts/setup.service.js';
import { accountLinks, activityLogs, sessions, users } from '../src/db/schema.js';
import { ADMIN, adminClient, Client, join, PASSWORD, startApp, tokenOf, type TestApp } from './helpers.js';

let t: TestApp;
let admin: Client;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.app.close());

describe('첫 실행', () => {
  it('다시 시작해도 관리자와 기본 프로젝트는 하나다', async () => {
    await t.app.get(SetupService).onApplicationBootstrap();
    const all = await t.db.select().from(users);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ loginId: 'admin', name: 'admin', isAdmin: true, mustChangePassword: true });
  });

  it('비밀번호를 바꾸기 전에는 다른 기능을 쓸 수 없다', async () => {
    const c = new Client(t.app);
    const login = await c.login('ADMIN', ADMIN.password).expect(200);
    expect(login.body).toMatchObject({ loginId: 'admin', mustChangePassword: true });
    const blocked = await c.get('/projects').expect(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await c.get('/me').expect(200);
  });

  it('비밀번호를 바꾸면 다른 세션이 끊긴다', async () => {
    const other = new Client(t.app);
    await other.login(ADMIN.loginId, ADMIN.password).expect(200);
    admin = await adminClient(t.app);
    await other.get('/me').expect(401);
    const projects = await admin.get('/projects').expect(200);
    expect(projects.body).toMatchObject({ items: [{ name: '기본 프로젝트', canManage: true }], nextCursor: null });
  });
});

describe('요청 보호', () => {
  it('Origin이 다르거나 없으면 거절한다', async () => {
    const http = t.app.getHttpServer();
    const body = { loginId: 'admin', password: 'changed-password' };
    await request(http).post('/api/auth/login').send(body).expect(403);
    await request(http).post('/api/auth/login').set('Origin', 'http://evil.example').send(body).expect(403);
  });
  it('로그인하지 않으면 401, 없는 경로는 404, 깨진 JSON은 400', async () => {
    const http = t.app.getHttpServer();
    expect((await request(http).get('/api/me').expect(401)).body.code).toBe('UNAUTHORIZED');
    expect((await request(http).get('/api/nothing').expect(404)).body.code).toBe('NOT_FOUND');
    const bad = await request(http).post('/api/auth/login').set('Origin', 'http://localhost:3000').set('Content-Type', 'application/json').send('{').expect(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
  });
  it('쿠키는 HttpOnly, SameSite=Lax다', async () => {
    const res = await new Client(t.app).login('admin', 'changed-password').expect(200);
    expect(res.headers['set-cookie']![0]).toMatch(/HttpOnly; SameSite=Lax/);
  });
});

describe('로그인 제한', () => {
  it('10번 실패하면 맞는 비밀번호도 막고, 없는 아이디도 똑같이 응답한다', async () => {
    await join(t.app, admin, 'limited');
    const c = new Client(t.app);
    for (const id of ['limited', 'nobody']) {
      for (let i = 0; i < 10; i++) {
        const res = await c.login(id, 'wrong-password').expect(401);
        expect(res.body.code).toBe('LOGIN_FAILED');
      }
    }
    expect((await c.login('limited', PASSWORD).expect(429)).body.code).toBe('TOO_MANY_ATTEMPTS');
    await c.login('nobody', PASSWORD).expect(429);
  });
  it('15분이 지나면 풀리고, 성공하면 횟수가 지워진다', () => {
    const limiter = new LoginLimiter();
    const minute = 60_000;
    for (let i = 0; i < 10; i++) expect(limiter.tryAttempt('a', i * minute)).toBe(true);
    expect(limiter.tryAttempt('a', 10 * minute)).toBe(false);
    expect(limiter.tryAttempt('a', 24 * minute + 1)).toBe(true);
    limiter.clear('a');
    for (let i = 0; i < 10; i++) expect(limiter.tryAttempt('a', 25 * minute)).toBe(true);
  });
});

describe('초대', () => {
  it('고른 프로젝트의 멤버로 가입하고 바로 로그인된다', async () => {
    const projectId = (await admin.get('/projects')).body.items[0].id;
    const { client } = await join(t.app, admin, 'hana', [projectId]);
    expect((await client.get('/projects').expect(200)).body.items).toMatchObject([{ id: projectId, canEdit: true, canManage: false }]);
  });
  it('동시에 두 번 제출해도 한 번만 가입된다', async () => {
    const url = (await admin.post('/invites').expect(201)).body.url as string;
    expect(url).toMatch(/^http:\/\/localhost:3000\/links\//);
    const submit = (loginId: string) => new Client(t.app).post(`/links/${tokenOf(url)}`, { loginId, name: '동시', password: PASSWORD });
    const codes = (await Promise.all([submit('race1'), submit('race2')])).map((r) => r.status).sort();
    expect(codes).toEqual([201, 410]);
    expect((await new Client(t.app).get(`/links/${tokenOf(url)}`).expect(410)).body.code).toBe('LINK_EXPIRED');
  });
  it('이미 있는 아이디면 409이고 링크는 다시 쓸 수 있다', async () => {
    const token = tokenOf((await admin.post('/invites').expect(201)).body.url);
    const c = new Client(t.app);
    await c.post(`/links/${token}`, { loginId: 'hana', name: '중복', password: PASSWORD }).expect(409);
    await c.post(`/links/${token}`, { loginId: 'Hana2', name: '새 사람', password: PASSWORD }).expect(201);
  });
  it('만료된 링크는 410, 없는 링크는 404', async () => {
    const token = tokenOf((await admin.post('/invites').expect(201)).body.url);
    await t.db.update(accountLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(sql`used_at is null`);
    await new Client(t.app).get(`/links/${token}`).expect(410);
    await new Client(t.app).post(`/links/${token}`, { loginId: 'late', name: '늦음', password: PASSWORD }).expect(410);
    await new Client(t.app).get('/links/none').expect(404);
  });
  it('쓰지 않은 초대를 보고 취소한다', async () => {
    const token = tokenOf((await admin.post('/invites').expect(201)).body.url);
    const list = (await admin.get('/invites').expect(200)).body.items;
    expect(list).toHaveLength(1);
    await admin.delete(`/invites/${list[0].id}`).expect(204);
    await new Client(t.app).get(`/links/${token}`).expect(404);
  });
  it('입력 오류는 필드별로 알려 준다', async () => {
    const token = tokenOf((await admin.post('/invites').expect(201)).body.url);
    const res = await new Client(t.app).post(`/links/${token}`, { loginId: 'a', name: ' ', password: 'short' }).expect(400);
    expect(Object.keys(res.body.fields)).toEqual(['loginId', 'name', 'password']);
    expect(res.body.fields.name).toBe('이름을 입력하세요.');
  });
});

describe('재설정과 내보내기', () => {
  it('새 재설정 링크를 만들면 이전 링크는 무효이고, 재설정하면 기존 세션이 끊긴다', async () => {
    const { client, id } = await join(t.app, admin, 'reset');
    const first = tokenOf((await admin.post(`/users/${id}/reset-link`).expect(201)).body.url);
    const second = tokenOf((await admin.post(`/users/${id}/reset-link`).expect(201)).body.url);
    await new Client(t.app).get(`/links/${first}`).expect(404);
    expect((await new Client(t.app).get(`/links/${second}`).expect(200)).body).toMatchObject({ kind: 'reset', loginId: 'reset' });
    await new Client(t.app).post(`/links/${second}`, { password: 'brand-new-password' }).expect(201);
    await client.get('/me').expect(401);
    await client.login('reset', 'brand-new-password').expect(200);
  });
  it('내보낸 멤버는 세션이 끊기고 로그인할 수 없다', async () => {
    const { client, id } = await join(t.app, admin, 'leaver');
    await admin.delete(`/users/${id}`).expect(204);
    await client.get('/me').expect(401);
    await client.login('leaver', PASSWORD).expect(401);
    const names = (await admin.get('/users').expect(200)).body.items.map((u: { loginId: string }) => u.loginId);
    expect(names).not.toContain('leaver');
    const token = tokenOf((await admin.post('/invites')).body.url);
    await new Client(t.app).post(`/links/${token}`, { loginId: 'leaver', name: '재가입', password: PASSWORD }).expect(409);
  });
  it('관리자는 자신을 내보낼 수 없다', async () => {
    const me = (await admin.get('/me')).body;
    await admin.delete(`/users/${me.id}`).expect(403);
  });
  it('서버 명령은 임시 비밀번호를 만들고 세션을 끊는다', async () => {
    const { loginId, password } = await resetAdminPassword(t.db);
    expect(loginId).toBe('admin');
    await admin.get('/me').expect(401);
    const res = await admin.login('admin', password).expect(200);
    expect(res.body.mustChangePassword).toBe(true);
    await admin.put('/me/password', { currentPassword: password, newPassword: 'changed-password' }).expect(204);
  });
});

describe('동시에 일어나는 일', () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 400));

  it('비밀번호를 확인하는 사이 재설정되면 옛 비밀번호로 로그인되지 않는다', async () => {
    const { id } = await join(t.app, admin, 'stale');
    const login = await t.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: await argon2.hash('replaced-password') }).where(eq(users.id, id));
      const pending = new Client(t.app).login('stale', PASSWORD).then((res) => res.status);
      await pause();
      return { pending };
    });
    expect(await login.pending).toBe(401);
  });

  it('재설정 링크를 제출하는 사이 링크가 무효가 되면 교착 없이 404다', async () => {
    const { id } = await join(t.app, admin, 'deadlock');
    const token = tokenOf((await admin.post(`/users/${id}/reset-link`).expect(201)).body.url);
    const submit = await t.db.transaction(async (tx) => {
      await tx.select().from(users).where(eq(users.id, id)).for('update');
      const pending = new Client(t.app).post(`/links/${token}`, { password: 'another-password' }).then((res) => res.status);
      await pause();
      await tx.delete(accountLinks).where(eq(accountLinks.userId, id));
      return { pending };
    });
    expect(await submit.pending).toBe(404);
  });
});

describe('세션과 이력', () => {
  it('만료된 세션은 401이고, 쓰면 만료일이 늘어난다', async () => {
    const { client, id } = await join(t.app, admin, 'session');
    const soon = new Date(Date.now() + 60_000);
    await t.db.update(sessions).set({ expiresAt: soon }).where(eq(sessions.userId, id));
    await client.get('/me').expect(200);
    const [row] = await t.db.select().from(sessions).where(eq(sessions.userId, id));
    expect(row!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(sessions.userId, id));
    await client.get('/me').expect(401);
  });
  it('이력은 DB에서도 고치거나 지울 수 없다', async () => {
    await expect(t.db.update(activityLogs).set({ action: 'x' })).rejects.toThrow();
    await expect(t.db.delete(activityLogs)).rejects.toThrow();
  });
  it('전체 이력은 관리자만 본다', async () => {
    const { client } = await join(t.app, admin, 'viewer');
    await client.get('/activities').expect(403);
    const items = (await admin.get('/activities').expect(200)).body.items;
    expect(items[0]).toMatchObject({ action: 'user.joined', actor: { name: '이름 viewer' } });
    expect(items.map((a: { action: string }) => a.action)).toContain('user.removed');
  });
  it('관리자는 설치할 때 만든 계정 하나뿐이고, 다른 계정은 관리자가 될 수 없다', async () => {
    const hana = await join(t.app, admin, 'onlymember');
    expect((await hana.client.get('/me').expect(200)).body.isAdmin).toBe(false);
    // 화면과 API에는 관리자로 올리는 길이 없다. DB를 직접 고쳐도 막힌다.
    await expect(t.db.update(users).set({ isAdmin: true }).where(eq(users.id, hana.id))).rejects.toThrow();
    await expect(t.db.insert(users).values({ loginId: 'second-admin', name: '둘째 관리자', passwordHash: 'x', isAdmin: true })).rejects.toThrow();
    expect((await t.db.select({ loginId: users.loginId }).from(users).where(eq(users.isAdmin, true))).map((u) => u.loginId)).toEqual(['admin']);
    await hana.client.patch('/me', { name: '이름만', isAdmin: true }).expect(200);
    expect((await hana.client.get('/me').expect(200)).body.isAdmin).toBe(false);
    await admin.delete(`/users/${hana.id}`).expect(204);
  });
  it('이름을 바꾼다', async () => {
    expect((await admin.patch('/me', { name: ' 이진우 ' }).expect(200)).body.name).toBe('이진우');
  });
});
