import type { ProjectDetail, Task } from '@ilgam/contract';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tasks } from '../src/db/schema.js';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let seo: { client: Client; id: string };
let manager: { client: Client; id: string };
let a: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  hana = await join(t.app, admin, 'hana', [a.id]);
  seo = await join(t.app, admin, 'seo', [a.id]);
  manager = await join(t.app, admin, 'manager', [a.id]);
  await admin.put(`/projects/${a.id}/members/${manager.id}`, { role: 'manager' }).expect(200);
});
afterAll(() => t.app.close());

const create = async (title: string, c = hana.client) => (await c.post('/tasks', { title, projectId: a.id }).expect(201)).body as Task;
const titles = async (query: string, c: Client) => (await c.get(`/tasks?projectId=${a.id}${query}`).expect(200)).body.items.map((x: Task) => x.title);
const actions = async () => (await admin.get(`/projects/${a.id}/activities`).expect(200)).body.items.map((x: { action: string }) => x.action);

describe('삭제', () => {
  it('멤버가 삭제하면 조회와 목록에서 사라지고 이력에 남는다', async () => {
    const task = await create('지울 업무');
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    await hana.client.get(`/tasks/${task.id}`).expect(404);
    await hana.client.get(`/tasks/${task.id}/activities`).expect(404);
    await hana.client.patch(`/tasks/${task.id}`, { title: '고침' }).expect(404);
    await hana.client.delete(`/tasks/${task.id}`).expect(404);
    expect(await titles('', hana.client)).not.toContain('지울 업무');
    expect((await hana.client.get('/tasks?assignee=me').expect(200)).body.items.map((x: Task) => x.title)).not.toContain('지울 업무');
    expect((await actions())[0]).toBe('task.deleted');
  });
  it('보기만 하는 사람은 403, 볼 수 없는 사람은 404', async () => {
    const outsider = await join(t.app, admin, 'outsider');
    const task = await create('남의 업무');
    await outsider.client.delete(`/tasks/${task.id}`).expect(404);
    await admin.patch(`/projects/${a.id}`, { isPublic: true }).expect(200);
    await outsider.client.delete(`/tasks/${task.id}`).expect(403);
    await admin.patch(`/projects/${a.id}`, { isPublic: false }).expect(200);
  });
});

describe('되돌리기', () => {
  it('삭제한 사람은 10분 안에 되돌릴 수 있고, 다른 멤버는 할 수 없다', async () => {
    const task = await create('되돌릴 업무');
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    await seo.client.post(`/tasks/${task.id}/restore`).expect(403);
    const back = (await hana.client.post(`/tasks/${task.id}/restore`).expect(200)).body as Task;
    expect(back).toMatchObject({ id: task.id, title: '되돌릴 업무', deletedAt: null });
    expect(await titles('', hana.client)).toContain('되돌릴 업무');
    expect((await actions())[0]).toBe('task.restored');
    await hana.client.post(`/tasks/${task.id}/restore`).expect(404);
  });
  it('10분이 지나면 프로젝트 관리자만 되돌린다', async () => {
    const task = await create('늦은 업무');
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    await t.db.update(tasks).set({ deletedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(tasks.id, task.id));
    await hana.client.post(`/tasks/${task.id}/restore`).expect(403);
    await manager.client.post(`/tasks/${task.id}/restore`).expect(200);
  });
});

describe('휴지통', () => {
  it('프로젝트 관리자만 보고, 최근에 지운 순으로 누가 언제 지웠는지 보인다', async () => {
    const first = await create('먼저 지움');
    const second = await create('나중에 지움');
    await hana.client.delete(`/tasks/${first.id}`).expect(204);
    await t.db.update(tasks).set({ deletedAt: new Date(Date.now() - 60_000) }).where(eq(tasks.id, first.id));
    await seo.client.delete(`/tasks/${second.id}`).expect(204);
    await hana.client.get(`/tasks?projectId=${a.id}&deleted=true`).expect(403);
    await manager.client.get('/tasks?deleted=true').expect(400);
    const page = (await manager.client.get(`/tasks?projectId=${a.id}&deleted=true`).expect(200)).body;
    const mine = page.items.filter((x: Task) => [first.id, second.id].includes(x.id));
    expect(mine.map((x: Task) => [x.title, x.deletedBy?.id])).toEqual([['나중에 지움', seo.id], ['먼저 지움', hana.id]]);
    expect(mine[0].deletedAt).toEqual(expect.any(String));
  });
  it('완전 삭제는 휴지통에 있는 업무만, 프로젝트 관리자만 한다', async () => {
    const task = await create('없앨 업무');
    await manager.client.delete(`/tasks/${task.id}/permanent`).expect(404);
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    await hana.client.delete(`/tasks/${task.id}/permanent`).expect(403);
    await manager.client.delete(`/tasks/${task.id}/permanent`).expect(204);
    expect(await t.db.select().from(tasks).where(eq(tasks.id, task.id))).toHaveLength(0);
    await manager.client.post(`/tasks/${task.id}/restore`).expect(404);
    expect(await titles('&deleted=true', manager.client)).not.toContain('없앨 업무');
    const [last] = (await admin.get(`/projects/${a.id}/activities`).expect(200)).body.items;
    expect(last).toMatchObject({ action: 'task.purged', changes: [{ field: 'title', from: '없앨 업무', to: null }] });
  });
});
