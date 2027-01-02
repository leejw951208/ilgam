import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projects } from '../src/db/schema.js';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let manager: { client: Client; id: string };
let member: { client: Client; id: string };
let outsider: { client: Client; id: string };
let priv: string;
let pub: string;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  priv = (await admin.post('/projects', { key: key(), name: '비공개' }).expect(201)).body.id;
  pub = (await admin.post('/projects', { key: key(), name: '공개', isPublic: true }).expect(201)).body.id;
  manager = await join(t.app, admin, 'manager', [priv, pub]);
  member = await join(t.app, admin, 'member', [priv, pub]);
  outsider = await join(t.app, admin, 'outsider');
  for (const p of [priv, pub]) await admin.put(`/projects/${p}/members/${manager.id}`, { role: 'manager' }).expect(200);
});
afterAll(() => t.app.close());

const who = () => ({ admin, manager: manager.client, member: member.client, outsider: outsider.client });
type Who = keyof ReturnType<typeof who>;
const each = async (expected: Record<Who, number>, call: (c: Client) => PromiseLike<{ status: number }>) => {
  const actual: Record<string, number> = {};
  for (const [name, client] of Object.entries(who())) actual[name] = (await call(client)).status;
  expect(actual).toEqual(expected);
};

describe('권한표', () => {
  it('보기', async () => {
    await each({ admin: 200, manager: 200, member: 200, outsider: 404 }, (c) => c.get(`/projects/${priv}`));
    await each({ admin: 200, manager: 200, member: 200, outsider: 200 }, (c) => c.get(`/projects/${pub}`));
    await each({ admin: 200, manager: 200, member: 200, outsider: 404 }, (c) => c.get(`/projects/${priv}/activities`));
    await each({ admin: 200, manager: 200, member: 200, outsider: 404 }, (c) => c.get(`/tasks?projectId=${priv}`));
  });
  it('업무 등록과 수정', async () => {
    await each({ admin: 201, manager: 201, member: 201, outsider: 404 }, (c) => c.post('/tasks', { title: 'x', projectId: priv }));
    await each({ admin: 201, manager: 201, member: 201, outsider: 403 }, (c) => c.post('/tasks', { title: 'x', projectId: pub }));
    const inPriv = (await admin.post('/tasks', { title: 'x', projectId: priv })).body.id;
    const inPub = (await admin.post('/tasks', { title: 'x', projectId: pub })).body.id;
    await each({ admin: 200, manager: 200, member: 200, outsider: 404 }, (c) => c.patch(`/tasks/${inPriv}`, { title: 'y' }));
    await each({ admin: 200, manager: 200, member: 200, outsider: 403 }, (c) => c.patch(`/tasks/${inPub}`, { title: 'y' }));
    expect((await outsider.client.get(`/tasks/${inPub}`).expect(200)).body.canEdit).toBe(false);
    await outsider.client.get(`/tasks/${inPriv}/activities`).expect(404);
  });
  it('프로젝트 수정과 공개 범위', async () => {
    await each({ admin: 200, manager: 200, member: 403, outsider: 403 }, (c) => c.patch(`/projects/${pub}`, { description: '설명' }));
    await each({ admin: 200, manager: 403, member: 403, outsider: 403 }, (c) => c.patch(`/projects/${pub}`, { isPublic: true }));
    await each({ admin: 201, manager: 403, member: 403, outsider: 403 }, (c) => c.post('/projects', { key: key(), name: '새 프로젝트' }));
  });
  it('멤버 넣고 빼기', async () => {
    const target = (await join(t.app, admin, 'target')).id;
    await each({ admin: 200, manager: 200, member: 403, outsider: 403 }, (c) => c.put(`/projects/${pub}/members/${target}`, { role: 'member' }));
    await each({ admin: 200, manager: 403, member: 403, outsider: 403 }, (c) => c.put(`/projects/${pub}/members/${target}`, { role: 'manager' }));
    // 이제 target은 프로젝트 관리자라 관리자만 내리거나 뺄 수 있다.
    await manager.client.put(`/projects/${pub}/members/${target}`, { role: 'member' }).expect(403);
    await manager.client.delete(`/projects/${pub}/members/${target}`).expect(403);
    await admin.delete(`/projects/${pub}/members/${target}`).expect(204);
    await admin.delete(`/projects/${pub}/members/${target}`).expect(404);
  });
  it('계정 관리', async () => {
    await each({ admin: 201, manager: 403, member: 403, outsider: 403 }, (c) => c.post('/invites'));
    await each({ admin: 200, manager: 403, member: 403, outsider: 403 }, (c) => c.get('/invites'));
    await each({ admin: 200, manager: 200, member: 403, outsider: 403 }, (c) => c.get('/users'));
    await each({ admin: 201, manager: 403, member: 403, outsider: 403 }, (c) => c.post(`/users/${outsider.id}/reset-link`));
    const target = (await join(t.app, admin, 'target2')).id;
    for (const c of [manager.client, member.client, outsider.client]) await c.delete(`/users/${target}`).expect(403);
  });
});

describe('프로젝트', () => {
  it('기본 상태와 유형을 순서대로 갖고, 만든 관리자는 멤버로 들어가지 않는다', async () => {
    const p = (await admin.post('/projects', { key: key(), name: '막 만든 곳' }).expect(201)).body;
    expect(p.statuses.map((s: { name: string }) => s.name)).toEqual(['할 일', '진행 중', '완료']);
    expect(p.types.map((s: { name: string }) => s.name)).toEqual(['기능', '버그', '문서', '기타']);
    expect(p).toMatchObject({ members: [], canEdit: true, canManage: true });
  });
  it('관리자는 프로젝트 멤버나 담당자가 될 수 없다', async () => {
    const me = (await admin.get('/me').expect(200)).body.id;
    await admin.put(`/projects/${priv}/members/${me}`, { role: 'manager' }).expect(403);
    await manager.client.put(`/projects/${priv}/members/${me}`, { role: 'member' }).expect(403);
    expect((await admin.get(`/projects/${priv}`).expect(200)).body.members.map((m: { id: string }) => m.id)).not.toContain(me);
    expect((await admin.post('/tasks', { title: 'x', projectId: priv, assigneeId: me }).expect(400)).body.fields).toHaveProperty('assigneeId');
    const task = (await admin.post('/tasks', { title: 'x', projectId: priv }).expect(201)).body;
    expect(task.assignee).toBeNull();
    expect((await manager.client.patch(`/tasks/${task.id}`, { assigneeId: me }).expect(400)).body.fields).toHaveProperty('assigneeId');
  });
  it('목록에는 볼 수 있는 것만 나온다', async () => {
    const names = (await outsider.client.get('/projects').expect(200)).body.items.map((p: { name: string }) => p.name);
    expect(names).toEqual(['공개']);
  });
  it('설정 변경을 이력에 남기고, 값이 같으면 남기지 않는다', async () => {
    await admin.patch(`/projects/${priv}`, { name: '바뀐 이름' }).expect(200);
    await admin.patch(`/projects/${priv}`, { name: '바뀐 이름' }).expect(200);
    const items = (await admin.get(`/projects/${priv}/activities`).expect(200)).body.items;
    expect(items[0]).toMatchObject({ action: 'project.updated', changes: [{ field: 'name', from: '비공개', to: '바뀐 이름' }] });
    expect(items.filter((a: { action: string }) => a.action === 'project.updated')).toHaveLength(1);
  });
  it('동시에 고쳐도 이력의 이전 값은 실제 이전 값이다', async () => {
    const id = (await admin.post('/projects', { key: key(), name: '처음' }).expect(201)).body.id;
    const save = await t.db.transaction(async (tx) => {
      await tx.update(projects).set({ name: '먼저' }).where(eq(projects.id, id));
      const pending = admin.patch(`/projects/${id}`, { name: '나중' }).then((res) => res.status);
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { pending };
    });
    expect(await save.pending).toBe(200);
    const items = (await admin.get(`/projects/${id}/activities`).expect(200)).body.items;
    expect(items[0].changes).toEqual([{ field: 'name', from: '먼저', to: '나중' }]);
  });
  it('형식이 잘못된 id는 404다', async () => {
    await admin.get('/projects/abc').expect(404);
  });
});
