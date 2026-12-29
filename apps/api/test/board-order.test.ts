import type { ProjectDetail, Task } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, Client, startApp, type TestApp, tokenOf } from './helpers.js';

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
  it('현황판 조회는 남은 업무를 한 번에, 놓인 순서대로 준다', async () => {
    const big = (await admin.post('/projects', { name: '큰 프로젝트' }).expect(201)).body as ProjectDetail;
    const made: Task[] = [];
    for (let i = 0; i < 60; i++) made.push(await create(`업무 ${i}`, big.id));
    const done = big.statuses.find((s) => s.kind === 'done')!.id;
    const doing = big.statuses.find((s) => s.kind === 'in_progress')!.id;
    await patch(made[0]!.id, { statusId: done });
    await admin.delete(`/tasks/${made[1]!.id}`).expect(204);
    await patch(made[2]!.id, { statusId: doing });
    await patch(made[3]!.id, { beforeId: made[59]!.id });
    const board = (await admin.get(`/projects/${big.id}/board`).expect(200)).body as { items: Task[]; nextCursor: string | null };
    expect(board.nextCursor).toBeNull();
    expect(board.items).toHaveLength(58);
    const todo = board.items.filter((x) => x.status.kind === 'todo').map((x) => x.title);
    expect(todo.slice(0, 3)).toEqual(['업무 3', '업무 59', '업무 58']);
    expect(todo).toHaveLength(57);
    expect(board.items.filter((x) => x.status.kind === 'in_progress').map((x) => x.title)).toEqual(['업무 2']);
    // 칸 안에서는 자리 값이 작은 것부터 온다.
    const orders = board.items.filter((x) => x.status.kind === 'todo').map((x) => x.order);
    expect(orders).toEqual([...orders].sort((x, y) => x - y));
  });
  it('볼 수 없는 프로젝트의 현황판은 404, 보기만 하는 사람도 볼 수는 있다', async () => {
    const invite = await admin.post('/invites', { projectIds: [] }).expect(201);
    const viewer = new Client(t.app);
    await viewer.post(`/links/${tokenOf(invite.body.url)}`, { loginId: 'viewer', name: '구경', password: 'viewer-password' }).expect(201);
    await viewer.get(`/projects/${p.id}/board`).expect(404);
    await admin.patch(`/projects/${p.id}`, { isPublic: true }).expect(200);
    const board = (await viewer.get(`/projects/${p.id}/board`).expect(200)).body;
    expect(board.items.every((x: Task) => x.canEdit === false)).toBe(true);
    await admin.patch(`/projects/${p.id}`, { isPublic: false }).expect(200);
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
