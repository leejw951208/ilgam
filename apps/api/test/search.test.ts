import type { ProjectDetail, Task } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let duri: { client: Client; id: string };
let a: ProjectDetail;
let b: ProjectDetail;
let open: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  b = (await admin.post('/projects', { key: key(), name: 'B' })).body;
  open = (await admin.post('/projects', { key: key(), name: '공개', isPublic: true })).body;
  hana = await join(t.app, admin, 'hana', [a.id]);
  duri = await join(t.app, admin, 'duri', [a.id, b.id]);
});
afterAll(() => t.app.close());

// 순서를 확인하는 테스트가 많다. 등록한 때가 밀리초까지 같으면 순서가 정해지지 않으므로 조금 띄운다.
const create = async (body: object, c: Client = duri.client) => {
  await new Promise((resolve) => setTimeout(resolve, 2));
  return (await c.post('/tasks', body).expect(201)).body as Task;
};
const search = async (query: Record<string, string>, c: Client = hana.client) =>
  (await c.get(`/tasks/search?${new URLSearchParams(query)}`).expect(200)).body as { items: Task[]; nextCursor: string | null };
const titles = async (query: Record<string, string>, c: Client = hana.client) => (await search(query, c)).items.map((task) => task.title);

describe('글자로 찾기', () => {
  beforeAll(async () => {
    await create({ title: '로그인 화면 Fix', projectId: a.id });
    const withText = await create({ title: '결제 오류', projectId: a.id });
    await duri.client.patch(`/tasks/${withText.id}`, { description: '카드사 응답이 늦을 때 로그인이 풀린다' }).expect(200);
    await create({ title: '할인율 50% 적용', projectId: a.id });
    await create({ title: '할인율 500 적용', projectId: a.id });
    await create({ title: 'snake_case 정리', projectId: a.id });
    await create({ title: 'snakeXcase 정리', projectId: a.id });
    await create({ title: 'C:\\temp 비우기', projectId: a.id });
  });

  it('제목과 설명에서 찾고, 최근에 등록한 것부터 준다', async () => {
    expect(await titles({ q: '로그인' })).toEqual(['결제 오류', '로그인 화면 Fix']);
  });
  it('영문 대소문자를 가리지 않는다', async () => {
    expect(await titles({ q: 'fix' })).toEqual(['로그인 화면 Fix']);
  });
  it('띄어 쓴 낱말이 모두 든 업무만 찾는다', async () => {
    expect(await titles({ q: '  화면   로그인 ' })).toEqual(['로그인 화면 Fix']);
    expect(await titles({ q: '로그인 결제' })).toEqual(['결제 오류']);
    expect(await titles({ q: '로그인 없는말' })).toEqual([]);
  });
  it('%와 _와 \\는 글자 그대로 찾는다', async () => {
    expect(await titles({ q: '50%' })).toEqual(['할인율 50% 적용']);
    expect(await titles({ q: 'snake_case' })).toEqual(['snake_case 정리']);
    expect(await titles({ q: '%' })).toEqual(['할인율 50% 적용']);
    expect(await titles({ q: '\\' })).toEqual(['C:\\temp 비우기']);
    expect(await titles({ q: '\\t' })).toEqual(['C:\\temp 비우기']);
  });
  it('찾는 말을 비우면 볼 수 있는 업무를 모두 준다', async () => {
    expect(await titles({})).toHaveLength(7);
    expect(await titles({ q: '   ' })).toHaveLength(7);
  });
  it('찾는 말이 100자를 넘으면 400', async () => {
    const res = await hana.client.get(`/tasks/search?q=${'가'.repeat(101)}`).expect(400);
    expect(res.body.fields).toHaveProperty('q');
  });
  it('DB가 받지 못하는 글자가 들어 있으면 400', async () => {
    const res = await hana.client.get('/tasks/search?q=%EA%B0%80%00').expect(400);
    expect(res.body.fields).toHaveProperty('q');
  });
});

describe('볼 수 있는 범위', () => {
  beforeAll(async () => {
    await create({ title: '범위 비공개 B', projectId: b.id });
    await create({ title: '범위 공개', projectId: open.id }, admin);
    const gone = await create({ title: '범위 지운 업무', projectId: a.id });
    await duri.client.delete(`/tasks/${gone.id}`).expect(204);
    await create({ title: '범위 A', projectId: a.id });
  });

  it('속하지 않은 비공개 프로젝트와 휴지통의 업무는 찾지 않는다', async () => {
    expect(await titles({ q: '범위' })).toEqual(['범위 A', '범위 공개']);
  });
  it('전체 공개 프로젝트의 업무는 찾지만 고칠 수는 없다', async () => {
    const [task] = (await search({ q: '범위 공개' })).items;
    expect(task).toMatchObject({ project: { name: '공개' }, canEdit: false });
  });
  it('속한 멤버와 관리자는 모두 찾는다', async () => {
    expect(await titles({ q: '범위' }, duri.client)).toEqual(['범위 A', '범위 공개', '범위 비공개 B']);
    expect(await titles({ q: '범위' }, admin)).toEqual(['범위 A', '범위 공개', '범위 비공개 B']);
  });
  it('볼 수 없는 프로젝트를 고르면 404', async () => {
    await hana.client.get(`/tasks/search?projectId=${b.id}`).expect(404);
  });
  it('로그인하지 않으면 401', async () => {
    await new Client(t.app).get('/tasks/search').expect(401);
  });
});

describe('거르기', () => {
  let bundleId: string;
  beforeAll(async () => {
    bundleId = (await duri.client.post(`/projects/${a.id}/bundles`, { name: '묶음1' }).expect(201)).body.id;
    const bug = a.types.find((type) => type.kind === 'bug')!.id;
    const done = a.statuses.find((status) => status.kind === 'done')!.id;
    await create({ title: '거르기 하나', projectId: a.id, assigneeId: hana.id, typeId: bug });
    await create({ title: '거르기 둘', projectId: a.id, assigneeId: null, bundleId });
    const finished = await create({ title: '거르기 셋', projectId: a.id });
    await duri.client.patch(`/tasks/${finished.id}`, { statusId: done }).expect(200);
    await create({ title: '거르기 넷', projectId: b.id });
  });

  it('프로젝트로 거른다', async () => {
    expect(await titles({ q: '거르기', projectId: b.id }, duri.client)).toEqual(['거르기 넷']);
  });
  it('담당자로 거른다. none은 담당자가 없는 업무다', async () => {
    expect(await titles({ q: '거르기', assigneeId: hana.id })).toEqual(['거르기 하나']);
    expect(await titles({ q: '거르기', assigneeId: 'none' })).toEqual(['거르기 둘']);
  });
  it('유형과 묶음으로 거른다', async () => {
    expect(await titles({ q: '거르기', typeIds: a.types.find((type) => type.kind === 'bug')!.id })).toEqual(['거르기 하나']);
    expect(await titles({ q: '거르기', bundleId })).toEqual(['거르기 둘']);
    expect(await titles({ q: '거르기', bundleId: 'none', projectId: a.id })).toEqual(['거르기 셋', '거르기 하나']);
  });
  it('남은 업무와 완료한 업무로 거른다', async () => {
    expect(await titles({ q: '거르기', state: 'done' })).toEqual(['거르기 셋']);
    expect(await titles({ q: '거르기', state: 'open' })).toEqual(['거르기 둘', '거르기 하나']);
    await hana.client.get('/tasks/search?state=all').expect(400);
  });
  it('여러 조건을 함께 건다', async () => {
    expect(await titles({ q: '거르기', projectId: a.id, assigneeId: hana.id, state: 'open' })).toEqual(['거르기 하나']);
  });
});

describe('나눠 읽기', () => {
  it('50건씩 빠짐없이, 겹치지 않게 읽는다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { key: key(), name: '많은 업무' })).body;
    for (let i = 0; i < 120; i += 1) await create({ title: `쪽 ${i}`, projectId: p.id }, admin);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await search({ q: '쪽', projectId: p.id, ...(cursor && { cursor }) }, admin);
      expect(page.items.length).toBeLessThanOrEqual(50);
      seen.push(...page.items.map((task) => task.title));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `쪽 ${119 - i}`));
  });
  it('남은 업무만 걸러도 빠짐없이 나눠 읽는다', async () => {
    const first = await search({ q: '쪽', state: 'open' }, admin);
    const second = await search({ q: '쪽', state: 'open', cursor: first.nextCursor! }, admin);
    expect([...first.items, ...second.items].map((task) => task.title)).toEqual(Array.from({ length: 100 }, (_, i) => `쪽 ${119 - i}`));
  });
  it('목록 위치가 틀리면 400', async () => {
    await admin.get('/tasks/search?cursor=broken').expect(400);
    // 모양은 맞지만 DB에 없는 0년
    const yearZero = Buffer.from(JSON.stringify(['0000-01-01T00:00:00.000Z', a.id])).toString('base64url');
    await admin.get(`/tasks/search?cursor=${yearZero}`).expect(400);
    await admin.get(`/tasks?done=true&cursor=${yearZero}`).expect(400);
  });
});
