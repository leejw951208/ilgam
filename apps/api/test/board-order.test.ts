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
  it('바로 뒤에 놓을 수도 있다. 앞과 뒤를 함께 주면 받지 않는다', async () => {
    const fresh = (await admin.post('/projects', { name: '뒤에 놓기' }).expect(201)).body as ProjectDetail;
    const [one, two, three] = [await create('하나', fresh.id), await create('둘', fresh.id), await create('셋', fresh.id)];
    const titles = async () => ((await admin.get(`/tasks?projectId=${fresh.id}&column=${fresh.statuses[0]!.id}`).expect(200)).body.items as Task[]).map((x) => x.title);
    expect(await titles()).toEqual(['셋', '둘', '하나']);
    await patch(three.id, { afterId: two.id });
    expect(await titles()).toEqual(['둘', '셋', '하나']);
    await patch(two.id, { afterId: one.id });
    expect(await titles()).toEqual(['셋', '하나', '둘']);
    expect((await admin.patch(`/tasks/${one.id}`, { beforeId: two.id, afterId: three.id }).expect(400)).body.fields).toHaveProperty('afterId');
    expect((await admin.patch(`/tasks/${one.id}`, { afterId: one.id }).expect(400)).body.fields).toHaveProperty('afterId');
  });
  it('칸마다 놓인 순서대로 50건씩 이어 읽는다', async () => {
    const big = (await admin.post('/projects', { name: '큰 프로젝트' }).expect(201)).body as ProjectDetail;
    const [todo, doing, done] = ['todo', 'in_progress', 'done'].map((kind) => big.statuses.find((s) => s.kind === kind)!.id);
    const made: Task[] = [];
    for (let i = 0; i < 120; i++) made.push(await create(`업무 ${i}`, big.id));
    await patch(made[0]!.id, { statusId: done });
    await patch(made[1]!.id, { statusId: done });
    await admin.delete(`/tasks/${made[2]!.id}`).expect(204);
    await patch(made[3]!.id, { statusId: doing });
    await patch(made[4]!.id, { beforeId: made[119]!.id });
    const read = async (column: string) => {
      const pages: Task[][] = [];
      let cursor = '';
      do {
        const page = (await admin.get(`/tasks?projectId=${big.id}&column=${column}${cursor && `&cursor=${cursor}`}`).expect(200)).body;
        pages.push(page.items);
        cursor = page.nextCursor ?? '';
      } while (cursor);
      return pages;
    };
    const pages = await read(todo);
    // 120건에서 완료 2건, 삭제 1건, 진행 중 1건을 빼면 할 일은 116건이다.
    expect(pages.map((x) => x.length)).toEqual([50, 50, 16]);
    const titles = pages.flat().map((x) => x.title);
    expect(titles.slice(0, 3)).toEqual(['업무 4', '업무 119', '업무 118']);
    expect(titles.at(-1)).toBe('업무 5');
    expect(new Set(titles).size).toBe(116);
    expect((await read(doing)).flat().map((x) => x.title)).toEqual(['업무 3']);
    // 완료 칸은 최근에 끝낸 순이다.
    expect((await read(done)).flat().map((x) => x.title)).toEqual(['업무 1', '업무 0']);
    const summary = (await admin.get(`/projects/${big.id}/board`).expect(200)).body;
    expect(Object.fromEntries(summary.columns.map((c: { statusId: string; count: number }) => [c.statusId, c.count]))).toEqual({ [todo]: 116, [doing]: 1, [done]: 2 });
    await admin.get(`/tasks?projectId=${big.id}&column=${todo}&cursor=broken`).expect(400);
    await admin.get(`/tasks?column=${todo}`).expect(400);
    expect((await admin.get(`/tasks?projectId=${big.id}&column=${p.statuses[0]!.id}`).expect(400)).body.fields).toHaveProperty('column');
  });
  it('담당자, 유형, 묶음으로 거른 칸과 개수를 서버가 준다', async () => {
    const f = (await admin.post('/projects', { name: '거르기' }).expect(201)).body as ProjectDetail;
    const invite = await admin.post('/invites', { projectIds: [f.id] }).expect(201);
    const hana = new Client(t.app);
    const hanaId = (await hana.post(`/links/${tokenOf(invite.body.url)}`, { loginId: 'hana', name: '김하나', password: 'member-password' }).expect(201)).body.id as string;
    const me = (await admin.get('/me').expect(200)).body.id as string;
    const [todo, doing] = [f.statuses[0]!.id, f.statuses.find((s) => s.kind === 'in_progress')!.id];
    const [feature, bug] = [f.types.find((x) => x.kind === 'feature')!.id, f.types.find((x) => x.kind === 'bug')!.id];
    const bundle = (await admin.post(`/projects/${f.id}/bundles`, { name: '묶음' }).expect(201)).body.id as string;
    const make = async (title: string, body: object) => (await admin.post('/tasks', { title, projectId: f.id, ...body }).expect(201)).body as Task;
    await make('내 기능', { typeId: feature, bundleId: bundle });
    await patch((await make('내 버그', { typeId: bug })).id, { statusId: doing });
    await make('하나 버그', { typeId: bug, assigneeId: hanaId, bundleId: bundle });
    await make('주인 없는 기능', { typeId: feature, assigneeId: null });
    await admin.delete(`/tasks/${(await make('지운 버그', { typeId: bug })).id}`).expect(204);
    const column = async (statusId: string, query: string) => ((await admin.get(`/tasks?projectId=${f.id}&column=${statusId}${query}`).expect(200)).body.items as Task[]).map((x) => x.title).sort();
    expect(await column(todo, `&assigneeId=${hanaId}`)).toEqual(['하나 버그']);
    expect(await column(todo, '&assigneeId=none')).toEqual(['주인 없는 기능']);
    expect(await column(todo, `&typeIds=${feature},${bug}&bundleId=${bundle}`)).toEqual(['내 기능', '하나 버그']);
    expect(await column(todo, `&typeIds=${bug}&bundleId=none`)).toEqual([]);
    await admin.get(`/tasks?projectId=${f.id}&column=${todo}&typeIds=broken`).expect(400);

    const board = async (query = '') => (await admin.get(`/projects/${f.id}/board${query}`).expect(200)).body;
    const all = await board();
    const count = (rows: { statusId: string; count: number }[], statusId: string) => rows.find((r) => r.statusId === statusId)?.count ?? 0;
    expect([count(all.columns, todo), count(all.columns, doing)]).toEqual([3, 1]);
    const person = (b: typeof all, id: string | null) => b.people.filter((r: { assigneeId: string | null }) => r.assigneeId === id).map((r: { statusId: string; count: number }) => [r.statusId, r.count]).sort();
    expect(person(all, me)).toEqual([[todo, 1], [doing, 1]].sort());
    expect(person(all, hanaId)).toEqual([[todo, 1]]);
    expect(person(all, null)).toEqual([[todo, 1]]);
    const type = (b: typeof all, id: string) => b.types.find((r: { typeId: string }) => r.typeId === id);
    expect(type(all, bug)).toMatchObject({ count: 2, total: 2 });
    // 담당자로 걸러도 사람별 수는 그대로이고, 유형별 수는 그 사람 것만 센다. total은 거르지 않은 수다.
    const mine = await board(`?assigneeId=${me}`);
    expect([count(mine.columns, todo), count(mine.columns, doing)]).toEqual([1, 1]);
    expect(person(mine, hanaId)).toEqual([[todo, 1]]);
    expect(type(mine, bug)).toMatchObject({ count: 1, total: 2 });
    // 유형으로 거르면 사람별 수도 그 유형만 센다.
    const bugs = await board(`?typeIds=${bug}`);
    expect(person(bugs, me)).toEqual([[doing, 1]]);
    expect(person(bugs, null)).toEqual([]);
    expect(count((await board(`?bundleId=${bundle}&typeIds=${feature}`)).columns, todo)).toBe(1);
    await admin.get(`/projects/${f.id}/board?assigneeId=broken`).expect(400);
  });
  it('볼 수 없는 프로젝트의 현황판은 404, 보기만 하는 사람도 볼 수는 있다', async () => {
    const invite = await admin.post('/invites', { projectIds: [] }).expect(201);
    const viewer = new Client(t.app);
    await viewer.post(`/links/${tokenOf(invite.body.url)}`, { loginId: 'viewer', name: '구경', password: 'viewer-password' }).expect(201);
    await viewer.get(`/projects/${p.id}/board`).expect(404);
    await viewer.get(`/tasks?projectId=${p.id}&column=${p.statuses[0]!.id}`).expect(404);
    await admin.patch(`/projects/${p.id}`, { isPublic: true }).expect(200);
    await viewer.get(`/projects/${p.id}/board`).expect(200);
    const page = (await viewer.get(`/tasks?projectId=${p.id}&column=${p.statuses[0]!.id}`).expect(200)).body;
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((x: Task) => x.canEdit === false)).toBe(true);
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
