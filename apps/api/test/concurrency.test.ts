import type { ProjectDetail, Task } from '@ilgam/contract';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tasks } from '../src/db/schema.js';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let p: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  p = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  hana = await join(t.app, admin, 'hana', [p.id]);
});
afterAll(() => t.app.close());

const url = (path: string) => `/projects/${p.id}/${path}`;
const task = async (body: object = {}) => (await hana.client.post('/tasks', { title: '업무', projectId: p.id, ...body }).expect(201)).body as Task;
const get = async (id: string) => (await hana.client.get(`/tasks/${id}`).expect(200)).body as Task;
const ROUNDS = 6;

describe('겹친 요청', () => {
  it('묶음 삭제와 업무의 묶음 변경이 겹쳐도 500이 나지 않고, 업무는 묶음 없음으로 끝난다', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const bundle = (await hana.client.post(url('bundles'), { name: `묶음 ${i}` }).expect(201)).body;
      const made = await task();
      const [patch, remove] = await Promise.all([
        hana.client.patch(`/tasks/${made.id}`, { bundleId: bundle.id }),
        admin.delete(url(`bundles/${bundle.id}`)),
      ]);
      expect([200, 400]).toContain(patch.status);
      expect(remove.status).toBe(204);
      expect((await get(made.id)).bundle).toBeNull();
    }
  });
  it('상태 제거와 카드 이동이 겹쳐도 500이 나지 않고, 없어진 상태에 업무가 남지 않는다', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const status = (await admin.post(url('statuses'), { name: `상태 ${i}` }).expect(201)).body;
      const made = await task();
      const [patch, remove] = await Promise.all([
        hana.client.patch(`/tasks/${made.id}`, { statusId: status.id }),
        admin.delete(url(`statuses/${status.id}`)),
      ]);
      expect([200, 400]).toContain(patch.status);
      expect([204, 400]).toContain(remove.status);
      if (remove.status === 204) expect((await get(made.id)).status.id).not.toBe(status.id);
      else await admin.delete(url(`statuses/${status.id}?moveTo=${p.statuses[0]!.id}`)).expect(204);
    }
  });
  it('유형 제거와 그 유형으로 등록하기가 겹쳐도 500이 나지 않는다', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const type = (await admin.post(url('types'), { name: `유형 ${i}` }).expect(201)).body;
      const [create, remove] = await Promise.all([
        hana.client.post('/tasks', { title: '겹침', projectId: p.id, typeId: type.id }),
        admin.delete(url(`types/${type.id}`)),
      ]);
      expect([201, 400]).toContain(create.status);
      expect([204, 400]).toContain(remove.status);
      if (remove.status === 400) await admin.delete(url(`types/${type.id}?moveTo=${p.types[0]!.id}`)).expect(204);
    }
  });
  it('두 사람이 같은 카드 앞에 동시에 놓아도 자리 값이 겹치지 않는다', async () => {
    const fresh = (await admin.post('/projects', { key: key(), name: '순서' }).expect(201)).body as ProjectDetail;
    const make = async (title: string) => (await admin.post('/tasks', { title, projectId: fresh.id }).expect(201)).body as Task;
    for (let i = 0; i < ROUNDS; i++) {
      const anchor = await make('기준');
      const [one, two] = [await make('하나'), await make('둘')];
      const results = await Promise.all([one, two].map((x) => admin.patch(`/tasks/${x.id}`, { beforeId: anchor.id })));
      expect(results.map((r) => r.status)).toEqual([200, 200]);
    }
    const orders = (await t.db.select({ order: tasks.boardOrder }).from(tasks).where(eq(tasks.projectId, fresh.id)).orderBy(asc(tasks.boardOrder))).map((x) => x.order);
    expect(new Set(orders).size).toBe(orders.length);
  });
  it('같은 칸에서 여러 카드를 동시에 옮겨도 서로 기다리다 멈추지 않는다', async () => {
    const fresh = (await admin.post('/projects', { key: key(), name: '교착' }).expect(201)).body as ProjectDetail;
    // 동시에 등록해 자리 값이 같은 카드를 만든다. 그 사이에 놓으면 칸 전체를 다시 벌려 놓게 된다.
    const made = (await Promise.all(Array.from({ length: 12 }, (_, i) => admin.post('/tasks', { title: `카드 ${i}`, projectId: fresh.id })))).map((r) => r.body as Task);
    expect(made.every((x) => x.id)).toBe(true);
    for (let round = 0; round < ROUNDS; round++) {
      const results = await Promise.all(made.map((card, i) => admin.patch(`/tasks/${card.id}`, i % 2 ? { beforeId: made[(i + 5) % 12]!.id } : { afterId: made[(i + 7) % 12]!.id })));
      expect(results.map((r) => r.status)).toEqual(made.map(() => 200));
    }
    const orders = (await t.db.select({ order: tasks.boardOrder }).from(tasks).where(eq(tasks.projectId, fresh.id))).map((x) => x.order);
    expect(new Set(orders).size).toBe(12);
  });
  it('되돌리기와 완전 삭제가 겹치면 한쪽만 된다', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const made = await task();
      await hana.client.delete(`/tasks/${made.id}`).expect(204);
      const [restore, purge] = await Promise.all([admin.post(`/tasks/${made.id}/restore`), admin.delete(`/tasks/${made.id}/permanent`)]);
      expect([[200, 404], [404, 204]]).toContainEqual([restore.status, purge.status]);
    }
  });
});
