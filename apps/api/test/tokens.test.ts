import { type ApiToken, type ApiTokenCreated, type ProjectDetail, type Task, TOKENS_PER_USER } from '@ilgam/contract';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetAdminPassword } from '../src/accounts/reset-admin.js';
import { activityLogs, apiTokens } from '../src/db/schema.js';
import { adminClient, Client, join, PASSWORD, startApp, type TestApp, tokenOf, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let a: ProjectDetail;
let open: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  open = (await admin.post('/projects', { key: key(), name: '공개', isPublic: true })).body;
  hana = await join(t.app, admin, 'hana', [a.id]);
});
afterAll(() => t.app.close());

const make = async (c: Client, name = 'Claude Code') => (await c.post('/tokens', { name }).expect(201)).body as ApiTokenCreated;
/** 쿠키도 Origin도 없이, 토큰만 들고 부른다. */
const withToken = (token: string) => {
  const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, body?: object) => {
    const req = request(t.app.getHttpServer())[method]('/api' + path).set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  return { get: (p: string) => call('get', p), post: (p: string, b: object = {}) => call('post', p, b), patch: (p: string, b: object) => call('patch', p, b), put: (p: string, b: object) => call('put', p, b), delete: (p: string) => call('delete', p) };
};

describe('토큰 만들고 끊기', () => {
  it('값은 만들 때 한 번만 보이고, DB에는 해시만 남는다', async () => {
    const created = await make(hana.client);
    expect(created).toMatchObject({ name: 'Claude Code', lastUsedAt: null });
    expect(created.token).toMatch(/^ilgam_[A-Za-z0-9_-]{40,}$/);
    const listed = (await hana.client.get('/tokens').expect(200)).body.items as ApiToken[];
    expect(listed).toEqual([{ id: created.id, name: 'Claude Code', createdAt: created.createdAt, lastUsedAt: null }]);
    const [row] = await t.db.select().from(apiTokens).where(eq(apiTokens.id, created.id));
    expect(JSON.stringify(row)).not.toContain(created.token);
    const logs = await t.db.select().from(activityLogs).where(eq(activityLogs.actorId, hana.id));
    expect(JSON.stringify(logs)).not.toContain(created.token);
    expect(logs.at(-1)).toMatchObject({ action: 'token.created', changes: [{ field: 'name', from: null, to: 'Claude Code' }] });
    await hana.client.delete(`/tokens/${created.id}`).expect(204);
  });
  it('남의 토큰은 보이지도 지워지지도 않는다', async () => {
    const mine = await make(hana.client, '하나 것');
    expect((await admin.get('/tokens').expect(200)).body.items).toEqual([]);
    await admin.delete(`/tokens/${mine.id}`).expect(404);
    await withToken(mine.token).get('/me').expect(200);
    await hana.client.delete(`/tokens/${mine.id}`).expect(204);
    await hana.client.delete(`/tokens/${mine.id}`).expect(404);
    await withToken(mine.token).get('/me').expect(401);
  });
  it(`이름이 있어야 하고, ${TOKENS_PER_USER}개까지 만든다. 겹쳐 만들어도 넘지 않는다`, async () => {
    expect((await hana.client.post('/tokens', { name: ' ' }).expect(400)).body.fields).toHaveProperty('name');
    for (let i = 0; i < TOKENS_PER_USER - 2; i += 1) await make(hana.client, `토큰 ${i}`);
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => hana.client.post('/tokens', { name: `겹침 ${i}` })));
    expect(results.map((res) => res.status).sort()).toEqual([201, 201, 400, 400, 400]);
    const all = (await hana.client.get('/tokens').expect(200)).body.items as ApiToken[];
    expect(all).toHaveLength(TOKENS_PER_USER);
    for (const token of all) await hana.client.delete(`/tokens/${token.id}`).expect(204);
  });
});

describe('토큰으로 부르기', () => {
  it('업무를 읽고, 등록하고, 고치고, 댓글을 단다. 그 사람의 권한 그대로다', async () => {
    const { token } = await make(hana.client);
    const api = withToken(token);
    expect((await api.get('/me').expect(200)).body).toMatchObject({ id: hana.id, loginId: 'hana' });
    expect(((await api.get('/projects').expect(200)).body.items as { name: string }[]).map((p) => p.name)).toEqual(['A', '공개']);
    expect((await api.get(`/projects/${a.id}`).expect(200)).body.statuses).toHaveLength(3);
    await api.get(`/projects/${a.id}/bundles`).expect(200);
    const task: Task = (await api.post('/tasks', { title: '토큰으로 등록', projectId: a.id }).expect(201)).body;
    expect(task).toMatchObject({ title: '토큰으로 등록', assignee: { id: hana.id } });
    const done = a.statuses.find((s) => s.kind === 'done')!.id;
    expect((await api.patch(`/tasks/${task.id}`, { statusId: done, description: '설명' }).expect(200)).body.status.kind).toBe('done');
    await api.post(`/tasks/${task.id}/comments`, { body: '토큰으로 단 댓글' }).expect(201);
    expect((await api.get(`/tasks/${task.id}/comments`).expect(200)).body.items[0].body).toBe('토큰으로 단 댓글');
    expect((await api.get('/tasks/search?q=' + encodeURIComponent('토큰으로')).expect(200)).body.items).toHaveLength(1);
    expect((await api.get('/tasks?assignee=me&done=true').expect(200)).body.items.map((x: Task) => x.id)).toContain(task.id);
    expect((await api.get(`/tasks/${task.id}/activities`).expect(200)).body.items[0].actor.id).toBe(hana.id);
    // 묶음을 만들고, 만든 묶음에 업무를 넣는다. 같은 이름은 만들지 못한다.
    const bundle = (await api.post(`/projects/${a.id}/bundles`, { name: '토큰으로 만든 묶음', description: '설명' }).expect(201)).body;
    expect(bundle).toMatchObject({ name: '토큰으로 만든 묶음', description: '설명' });
    expect((await api.patch(`/tasks/${task.id}`, { bundleId: bundle.id }).expect(200)).body.bundle).toEqual({ id: bundle.id, name: '토큰으로 만든 묶음' });
    expect((await api.post(`/projects/${a.id}/bundles`, { name: '토큰으로 만든 묶음' }).expect(400)).body.fields).toHaveProperty('name');
    // 속하지 않은 전체 공개 프로젝트에는 등록하지 못한다.
    await api.post('/tasks', { title: 'x', projectId: open.id }).expect(403);
    await api.post(`/projects/${open.id}/bundles`, { name: 'x' }).expect(403);
    // 마지막으로 쓴 때가 남는다.
    expect(((await hana.client.get('/tokens').expect(200)).body.items as ApiToken[])[0]!.lastUsedAt).not.toBeNull();
  });
  it('휴지통으로 옮길 수는 있지만, 되돌리거나 완전히 지울 수는 없다', async () => {
    const { token, id } = await make(hana.client, '휴지통 확인');
    const api = withToken(token);
    const task: Task = (await api.post('/tasks', { title: '휴지통으로 갈 업무', projectId: a.id }).expect(201)).body;
    await api.delete(`/tasks/${task.id}`).expect(204);
    await api.get(`/tasks/${task.id}`).expect(404);
    await api.delete(`/tasks/${task.id}`).expect(404);
    expect((await api.post(`/tasks/${task.id}/restore`).expect(403)).body.message).toContain('개인 토큰');
    expect((await api.delete(`/tasks/${task.id}/permanent`).expect(403)).body.message).toContain('개인 토큰');
    // 지운 사람은 화면에서 바로 되돌릴 수 있고, 이력에 누가 지웠는지 남는다.
    expect((await hana.client.post(`/tasks/${task.id}/restore`).expect(200)).body.title).toBe('휴지통으로 갈 업무');
    const log = (await hana.client.get(`/tasks/${task.id}/activities`).expect(200)).body.items.map((x: { action: string; actor: { id: string } }) => [x.action, x.actor.id]);
    expect(log.slice(0, 2)).toEqual([['task.restored', hana.id], ['task.deleted', hana.id]]);
    // 속하지 않은 전체 공개 프로젝트의 업무는 옮기지 못한다.
    const other: Task = (await admin.post('/tasks', { title: '남의 업무', projectId: open.id }).expect(201)).body;
    await api.delete(`/tasks/${other.id}`).expect(403);
    await hana.client.delete(`/tokens/${id}`).expect(204);
  });
  it('완전 삭제, 설정, 계정, 토큰 관리는 토큰으로 할 수 없다', async () => {
    const { token, id } = await make(admin, '관리자 토큰');
    const api = withToken(token);
    const task: Task = (await api.post('/tasks', { title: '지워지면 안 됨', projectId: a.id }).expect(201)).body;
    const comment = (await api.post(`/tasks/${task.id}/comments`, { body: '댓글' }).expect(201)).body;
    const bundle = (await admin.post(`/projects/${a.id}/bundles`, { name: '토큰으로 못 고칠 묶음' }).expect(201)).body;
    const denied = [
      api.delete(`/comments/${comment.id}`), api.patch(`/comments/${comment.id}`, { body: 'x' }),
      api.post(`/tasks/${task.id}/restore`), api.delete(`/tasks/${task.id}/permanent`), api.get(`/tasks/${task.id}/files`),
      api.post('/projects', { key: key(), name: 'x' }), api.patch(`/projects/${a.id}`, { name: 'x' }), api.delete(`/projects/${a.id}`), api.get('/projects/archived'),
      api.put(`/projects/${a.id}/members/${hana.id}`, { role: 'manager' }), api.patch(`/projects/${a.id}/bundles/${bundle.id}`, { name: 'x' }), api.delete(`/projects/${a.id}/bundles/${bundle.id}`),
      api.post(`/projects/${a.id}/statuses`, { name: 'x' }), api.get(`/projects/${a.id}/slack`),
      api.get('/users'), api.delete(`/users/${hana.id}`), api.post('/invites', {}), api.get('/activities'), api.get('/news'),
      api.get('/tokens'), api.post('/tokens', { name: 'x' }), api.delete(`/tokens/${id}`),
      api.patch('/me', { name: 'x' }), api.put('/me/password', { currentPassword: 'changed-password', newPassword: 'another-password' }),
      api.post('/auth/logout'), api.get('/push/key'), api.post('/holidays', { date: '2027-05-05', name: 'x' }),
    ];
    for (const res of await Promise.all(denied)) {
      expect(res.status, `${res.request.method} ${res.request.url}`).toBe(403);
      expect(res.body.message).toContain('개인 토큰');
    }
    await admin.get(`/tasks/${task.id}`).expect(200);
    await admin.delete(`/tokens/${id}`).expect(204);
  });
  it('틀린 토큰은 401이고, 쿠키가 있어도 토큰으로만 본다', async () => {
    await withToken('ilgam_' + 'x'.repeat(43)).get('/me').expect(401);
    await hana.client.get('/me').set('Authorization', 'Bearer ilgam_' + 'x'.repeat(43)).expect(401);
    // 일감의 토큰 모양이 아닌 Authorization(앞단 프록시의 기본 인증 등)은 무시하고 쿠키로 본다.
    await hana.client.get('/me').set('Authorization', 'Basic dXNlcjpwYXNz').expect(200);
    await request(t.app.getHttpServer()).get('/api/me').set('Authorization', 'Basic dXNlcjpwYXNz').expect(401);
    // 토큰 없이 Origin도 없으면 값을 바꾸는 요청은 여전히 막힌다.
    await request(t.app.getHttpServer()).post('/api/tasks').send({ title: 'x' }).expect(403);
  });
  it('토큰 모양이 조금이라도 다르면 토큰으로 보지 않아, Origin 없는 요청이 그대로 막힌다', async () => {
    const { token, id } = await make(hana.client, '모양 확인');
    const raw = token.slice('ilgam_'.length);
    // 헤더 값 끝의 공백은 HTTP가 원래 떼고 읽으므로 넣지 않는다.
    for (const header of [`bearer ${token}`, `Bearer  ${token}`, `Token ${token}`, `Bearer ${raw}`, 'Bearer ilgam_' + 'a'.repeat(19), 'Bearer ilgam_' + 'a'.repeat(101)]) {
      const res = await request(t.app.getHttpServer()).post('/api/tasks').set('Authorization', header).send({ title: 'x', projectId: a.id });
      expect(res.status, header).toBe(403);
      expect(res.body.message).toContain('APP_URL');
    }
    await hana.client.delete(`/tokens/${id}`).expect(204);
  });
  it('쿠키와 토큰을 함께 보내면 토큰으로 보고, 토큰이 할 수 없는 일은 막는다', async () => {
    const { token, id } = await make(hana.client, '쿠키와 함께');
    const task: Task = (await hana.client.post('/tasks', { title: '쿠키로 등록', projectId: a.id }).expect(201)).body;
    const res = await hana.client.patch('/me', { name: '바뀌면 안 됨' }).set('Authorization', `Bearer ${token}`).expect(403);
    expect(res.body.message).toContain('개인 토큰');
    expect((await hana.client.get('/me').expect(200)).body.name).not.toBe('바뀌면 안 됨');
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    await hana.client.delete(`/tokens/${id}`).expect(204);
  });
  it('로그인처럼 누구나 부르는 API는 토큰 모양의 헤더가 있어도 Origin을 확인한다', async () => {
    const fake = 'Bearer ilgam_' + 'a'.repeat(43);
    const res = await request(t.app.getHttpServer()).post('/api/auth/login').set('Authorization', fake).send({ loginId: 'hana', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('APP_URL');
    await request(t.app.getHttpServer()).get('/api/health').set('Authorization', fake).expect(200);
  });
  it('등록할 때 설명도 함께 넣는다', async () => {
    const { token, id } = await make(hana.client, '설명 확인');
    const task: Task = (await withToken(token).post('/tasks', { title: '설명이 있는 업무', description: '한 번에 등록', projectId: a.id }).expect(201)).body;
    expect(task.description).toBe('한 번에 등록');
    expect((await hana.client.post('/tasks', { title: '설명 없는 업무', projectId: a.id }).expect(201)).body.description).toBe('');
    await hana.client.delete(`/tokens/${id}`).expect(204);
  });
});

describe('토큰이 끊기는 때', () => {
  it('비밀번호를 바꾸면 끊긴다', async () => {
    const who = await join(t.app, admin, 'changer', [a.id]);
    const { token } = await make(who.client);
    await withToken(token).get('/me').expect(200);
    await who.client.put('/me/password', { currentPassword: PASSWORD, newPassword: 'another-password' }).expect(204);
    await withToken(token).get('/me').expect(401);
    expect((await who.client.get('/tokens').expect(200)).body.items).toEqual([]);
  });
  it('비밀번호 변경과 겹쳐 만든 토큰도 남지 않는다', async () => {
    for (let round = 0; round < 4; round += 1) {
      const who = await join(t.app, admin, `racer${round}`, [a.id]);
      // 훔친 로그인으로 토큰을 계속 만드는 사이에, 주인이 다른 기기에서 비밀번호를 바꾼다.
      const other = new Client(t.app);
      await other.login(`racer${round}`, PASSWORD).expect(200);
      const results = await Promise.all([
        ...Array.from({ length: 6 }, (_, i) => who.client.post('/tokens', { name: `훔친 로그인 ${i}` })),
        other.put('/me/password', { currentPassword: PASSWORD, newPassword: 'another-password' }),
      ]);
      expect(results.at(-1)!.status).toBe(204);
      for (const res of results.slice(0, -1)) expect([201, 401]).toContain(res.status);
      for (const res of results.slice(0, -1)) if (res.status === 201) await withToken(res.body.token).get('/me').expect(401);
      expect(await t.db.select().from(apiTokens).where(eq(apiTokens.userId, who.id))).toEqual([]);
    }
  });
  it('재설정 링크로 비밀번호를 다시 정하면 끊긴다', async () => {
    const who = await join(t.app, admin, 'forgetful', [a.id]);
    const { token } = await make(who.client);
    const link = (await admin.post(`/users/${who.id}/reset-link`).expect(201)).body;
    await withToken(token).get('/me').expect(200);
    await new Client(t.app).post(`/links/${tokenOf(link.url)}`, { password: 'brand-new-password' }).expect(201);
    await withToken(token).get('/me').expect(401);
  });
  it('내보내면 끊긴다', async () => {
    const who = await join(t.app, admin, 'leaver', [a.id]);
    const { token } = await make(who.client);
    await admin.delete(`/users/${who.id}`).expect(204);
    await withToken(token).get('/me').expect(401);
    expect(await t.db.select().from(apiTokens).where(eq(apiTokens.userId, who.id))).toEqual([]);
  });
  it('서버 명령으로 관리자 비밀번호를 재설정하면 관리자의 토큰이 끊긴다', async () => {
    const { token } = await make(admin, '관리자 것');
    await withToken(token).get('/me').expect(200);
    await resetAdminPassword(t.db);
    await withToken(token).get('/me').expect(401);
  });
});
