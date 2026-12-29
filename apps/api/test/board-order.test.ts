import type { ProjectDetail, Task } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, type Client, startApp, type TestApp } from './helpers.js';

let t: TestApp;
let admin: Client;
let p: ProjectDetail;
let other: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  p = (await admin.post('/projects', { name: 'A' })).body;
  other = (await admin.post('/projects', { name: 'B' })).body;
});
afterAll(() => t.app.close());

const create = async (title: string, projectId = p.id) => (await admin.post('/tasks', { title, projectId }).expect(201)).body as Task;
const patch = async (id: string, body: object) => (await admin.patch(`/tasks/${id}`, body).expect(200)).body as Task;
const statusOf = (kind: string) => p.statuses.find((s) => s.kind === kind)!.id;
/** 현황판이 보이는 순서: order가 작은 것부터, 같으면 최근 등록 순 */
const column = async (kind: string) => ((await admin.get(`/tasks?projectId=${p.id}`).expect(200)).body.items as Task[])
  .filter((x) => x.status.kind === kind)
  .sort((x, y) => x.order - y.order || y.createdAt.localeCompare(x.createdAt))
  .map((x) => x.title);

describe('현황판 카드 순서', () => {
  it('새 업무는 칸 맨 위에 놓인다', async () => {
    for (const title of ['하나', '둘', '셋']) await create(title);
    expect(await column('todo')).toEqual(['셋', '둘', '하나']);
  });
  it('다른 카드 앞이나 맨 아래로 옮기고, 순서만 바꾸면 이력에 남지 않는다', async () => {
    const [three, two, one] = (await admin.get(`/tasks?projectId=${p.id}`).expect(200)).body.items as Task[];
    await patch(one!.id, { beforeId: three!.id });
    expect(await column('todo')).toEqual(['하나', '셋', '둘']);
    await patch(one!.id, { beforeId: two!.id });
    expect(await column('todo')).toEqual(['셋', '하나', '둘']);
    await patch(three!.id, { beforeId: null });
    expect(await column('todo')).toEqual(['하나', '둘', '셋']);
    expect((await admin.get(`/tasks/${one!.id}/activities`).expect(200)).body.items).toHaveLength(1);
  });
  it('다른 칸으로 옮기면서 자리도 정한다', async () => {
    const a = await create('가');
    const b = await create('나');
    const c = await create('다');
    await patch(a.id, { statusId: statusOf('in_progress') });
    await patch(b.id, { statusId: statusOf('in_progress') });
    expect(await column('in_progress')).toEqual(['나', '가']);
    const moved = await patch(c.id, { statusId: statusOf('in_progress'), beforeId: a.id });
    expect(moved.startedAt).not.toBeNull();
    expect(await column('in_progress')).toEqual(['나', '다', '가']);
    await patch(c.id, { statusId: statusOf('todo'), beforeId: null });
    expect((await column('todo')).at(-1)).toBe('다');
  });
  it('같은 칸에 없는 업무 앞에는 놓을 수 없다', async () => {
    const mine = await create('여기');
    const far = await create('다른 프로젝트', other.id);
    const doing = await create('진행 중인 것');
    await patch(doing.id, { statusId: statusOf('in_progress') });
    for (const beforeId of [far.id, doing.id, mine.id]) {
      expect((await admin.patch(`/tasks/${mine.id}`, { beforeId }).expect(400)).body.fields).toHaveProperty('beforeId');
    }
  });
});
