import type { BundleList, ProjectDetail, Task } from '@ilgam/contract';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectStatuses, tasks } from '../src/db/schema.js';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let outsider: { client: Client; id: string };

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  hana = await join(t.app, admin, 'hana');
  outsider = await join(t.app, admin, 'outsider');
});
afterAll(() => t.app.close());

/** 테스트마다 새 프로젝트를 써서 서로 영향을 주지 않게 한다. */
const project = async (name: string) => {
  const p = (await admin.post('/projects', { key: key(), name }).expect(201)).body as ProjectDetail;
  await admin.put(`/projects/${p.id}/members/${hana.id}`, { role: 'member' }).expect(200);
  return p;
};
const detail = async (id: string) => (await admin.get(`/projects/${id}`).expect(200)).body as ProjectDetail;
const task = async (projectId: string, title: string, body: object = {}, c = admin) => (await c.post('/tasks', { title, projectId, ...body }).expect(201)).body as Task;
const patch = async (id: string, body: object) => (await admin.patch(`/tasks/${id}`, body).expect(200)).body as Task;
const get = async (id: string) => (await admin.get(`/tasks/${id}`).expect(200)).body as Task;
/** 현황판 한 칸에 보이는 순서 */
const column = async (statusId: string) => (await t.db
  .select({ id: tasks.id, title: tasks.title }).from(tasks)
  .where(and(eq(tasks.statusId, statusId), isNull(tasks.deletedAt)))
  .orderBy(asc(tasks.boardOrder), desc(tasks.createdAt), desc(tasks.id)));

describe('현황판 카드 자리', () => {
  it('같은 자리에 60번 놓아도 늘 놓은 자리에 들어간다', async () => {
    const p = await project('자리');
    const todo = p.statuses[0]!.id;
    let below = (await task(p.id, '맨 아래')).id;
    const top = await task(p.id, '맨 위');
    for (let i = 0; i < 60; i++) {
      const made = await task(p.id, `끼움 ${i}`);
      await patch(made.id, { beforeId: below });
      const now = await column(todo);
      expect([now[0]!.title, now[1]!.title]).toEqual(['맨 위', `끼움 ${i}`]);
      below = made.id;
    }
    expect(top.id).toBe((await column(todo))[0]!.id);
  });
  it('휴지통에 있는 업무 앞에는 놓을 수 없다', async () => {
    const p = await project('휴지통 자리');
    const gone = await task(p.id, '지운 것');
    const mine = await task(p.id, '옮길 것');
    await admin.delete(`/tasks/${gone.id}`).expect(204);
    expect((await admin.patch(`/tasks/${mine.id}`, { beforeId: gone.id }).expect(400)).body.fields).toHaveProperty('beforeId');
  });
  it('상태를 제거하며 옮긴 업무는 순서를 지킨 채 옮겨 간 칸 맨 위에 놓인다', async () => {
    const p = await project('일괄 이동');
    const review = (await admin.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201)).body;
    const doing = p.statuses.find((s) => s.kind === 'in_progress')!.id;
    for (const title of ['진행 1', '진행 2']) await patch((await task(p.id, title)).id, { statusId: doing });
    for (const title of ['검토 1', '검토 2', '검토 3']) await patch((await task(p.id, title)).id, { statusId: review.id });
    const before = (await column(review.id)).map((x) => x.title);
    await admin.delete(`/projects/${p.id}/statuses/${review.id}?moveTo=${doing}`).expect(204);
    expect((await column(doing)).map((x) => x.title)).toEqual([...before, '진행 2', '진행 1']);
  });
});

describe('휴지통', () => {
  it('50건이 넘으면 다음 쪽으로 이어진다', async () => {
    const p = await project('많은 휴지통');
    for (let i = 0; i < 55; i++) await admin.delete(`/tasks/${(await task(p.id, `업무 ${i}`)).id}`).expect(204);
    const first = (await admin.get(`/tasks?projectId=${p.id}&deleted=true`).expect(200)).body;
    expect(first.items).toHaveLength(50);
    const second = (await admin.get(`/tasks?projectId=${p.id}&deleted=true&cursor=${first.nextCursor}`).expect(200)).body;
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((x: Task) => x.id)).size).toBe(55);
  });
  it('휴지통에 있는 동안 상태, 유형, 묶음이 없어진 업무도 옮겨진 값으로 되돌아온다', async () => {
    const p = await project('되돌리기');
    const status = (await admin.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201)).body;
    const type = (await admin.post(`/projects/${p.id}/types`, { name: '디자인' }).expect(201)).body;
    const bundle = (await admin.post(`/projects/${p.id}/bundles`, { name: '묶음' }).expect(201)).body;
    const made = await task(p.id, '버려진 업무', { typeId: type.id, bundleId: bundle.id });
    await patch(made.id, { statusId: status.id });
    await admin.delete(`/tasks/${made.id}`).expect(204);
    await admin.delete(`/projects/${p.id}/statuses/${status.id}?moveTo=${p.statuses[0]!.id}`).expect(204);
    await admin.delete(`/projects/${p.id}/types/${type.id}?moveTo=${p.types[0]!.id}`).expect(204);
    await admin.delete(`/projects/${p.id}/bundles/${bundle.id}`).expect(204);
    const back = (await admin.post(`/tasks/${made.id}/restore`).expect(200)).body as Task;
    expect(back).toMatchObject({ status: { kind: 'todo' }, type: { id: p.types[0]!.id }, bundle: null, startedAt: null });
  });
  it('보기만 하는 사람은 되돌릴 수 없고, 볼 수 없는 사람에게는 없는 업무다', async () => {
    const p = await project('권한');
    const made = await task(p.id, '지운 업무');
    await admin.delete(`/tasks/${made.id}`).expect(204);
    await outsider.client.post(`/tasks/${made.id}/restore`).expect(404);
    await outsider.client.delete(`/tasks/${made.id}/permanent`).expect(404);
    await admin.patch(`/projects/${p.id}`, { isPublic: true }).expect(200);
    await outsider.client.post(`/tasks/${made.id}/restore`).expect(403);
    await outsider.client.delete(`/tasks/${made.id}/permanent`).expect(403);
  });
});

describe('상태와 유형 설정', () => {
  it('20개까지만 추가할 수 있다', async () => {
    const p = await project('한도');
    for (let i = 0; i < 20; i++) await admin.post(`/projects/${p.id}/types`, { name: `유형 ${i}` }).expect(201);
    expect((await admin.post(`/projects/${p.id}/types`, { name: '하나 더' }).expect(400)).body.fields).toHaveProperty('name');
  });
  it('다른 프로젝트의 상태는 고치거나 제거할 수 없고, 옮길 곳으로도 쓸 수 없다', async () => {
    const [a, b] = [await project('가'), await project('나')];
    const mine = (await admin.post(`/projects/${a.id}/statuses`, { name: '검토' }).expect(201)).body;
    const theirs = (await admin.post(`/projects/${b.id}/statuses`, { name: '검토' }).expect(201)).body;
    await admin.patch(`/projects/${a.id}/statuses/${theirs.id}`, { name: '새 이름' }).expect(404);
    await admin.delete(`/projects/${a.id}/statuses/${theirs.id}`).expect(404);
    await patch((await task(a.id, '검토 중')).id, { statusId: mine.id });
    expect((await admin.delete(`/projects/${a.id}/statuses/${mine.id}?moveTo=${theirs.id}`).expect(400)).body.fields).toHaveProperty('moveTo');
    await outsider.client.post(`/projects/${a.id}/statuses`, { name: 'x' }).expect(404);
  });
  it('순서에 같은 상태를 두 번 넣으면 받지 않고, 순서가 그대로면 이력을 남기지 않는다', async () => {
    const p = await project('순서');
    const review = (await admin.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201)).body;
    const doing = p.statuses.find((s) => s.kind === 'in_progress')!.id;
    await admin.put(`/projects/${p.id}/statuses/order`, { ids: [review.id, review.id] }).expect(400);
    const logs = async () => (await admin.get(`/projects/${p.id}/activities`).expect(200)).body.items.length;
    const before = await logs();
    await admin.put(`/projects/${p.id}/statuses/order`, { ids: [doing, review.id] }).expect(204);
    expect(await logs()).toBe(before);
    await admin.put(`/projects/${p.id}/statuses/order`, { ids: [review.id, doing] }).expect(204);
    expect(await logs()).toBe(before + 1);
  });
  it('할 일로 옮기며 상태를 제거하면 시작일이 비고, 남은 업무 수에 휴지통 업무가 들어 있음을 알린다', async () => {
    const p = await project('할 일로');
    const review = (await admin.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201)).body;
    const made = await patch((await task(p.id, '시작한 업무')).id, { statusId: review.id });
    expect(made.startedAt).not.toBeNull();
    const gone = await patch((await task(p.id, '지울 업무')).id, { statusId: review.id });
    await admin.delete(`/tasks/${gone.id}`).expect(204);
    const refused = (await admin.delete(`/projects/${p.id}/statuses/${review.id}`).expect(400)).body;
    expect(refused.fields.moveTo).toContain('2개');
    expect(refused.fields.moveTo).toContain('휴지통');
    await admin.delete(`/projects/${p.id}/statuses/${review.id}?moveTo=${p.statuses[0]!.id}`).expect(204);
    expect((await get(made.id)).startedAt).toBeNull();
    const [log] = (await admin.get(`/projects/${p.id}/activities`).expect(200)).body.items;
    expect(log).toMatchObject({ action: 'status.deleted', changes: [{ field: 'name', from: '검토', to: null }, { field: 'moved', from: '2개', to: '할 일' }] });
  });
  it('같은 이름의 상태는 DB에서도 막는다', async () => {
    const p = await project('제약');
    await expect(t.db.insert(projectStatuses).values({ projectId: p.id, kind: 'custom', name: '할 일', position: 9 })).rejects.toThrow();
  });
});

describe('묶음', () => {
  it('고친 뒤의 응답에도 업무 수가 맞게 들어 있고, 추가한 상태의 업무는 따로 센다', async () => {
    const p = await project('묶음 수');
    const review = (await admin.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201)).body;
    const bundle = (await admin.post(`/projects/${p.id}/bundles`, { name: '묶음' }).expect(201)).body;
    await task(p.id, '하나', { bundleId: bundle.id });
    await patch((await task(p.id, '둘', { bundleId: bundle.id })).id, { statusId: review.id });
    const renamed = (await admin.patch(`/projects/${p.id}/bundles/${bundle.id}`, { name: '새 이름' }).expect(200)).body;
    expect(renamed.counts).toEqual({ todo: 1, in_progress: 0, custom: 1, done: 0 });
    const list = (await admin.get(`/projects/${p.id}/bundles`).expect(200)).body as BundleList;
    expect(list.items[0]!.counts).toEqual(renamed.counts);
  });
});
