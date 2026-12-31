import type { ProjectDetail, Task } from '@ilgam/contract';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tasks } from '../src/db/schema.js';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let a: ProjectDetail;
let b: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  b = (await admin.post('/projects', { key: key(), name: 'B' })).body;
  hana = await join(t.app, admin, 'hana', [a.id, b.id]);
});
afterAll(() => t.app.close());

const create = async (body: object, c = hana.client) => (await c.post('/tasks', body).expect(201)).body as Task;
const move = async (task: Task, kind: string) => {
  const statusId = a.statuses.find((s) => s.kind === kind)!.id;
  return (await hana.client.patch(`/tasks/${task.id}`, { statusId }).expect(200)).body as Task;
};

describe('등록', () => {
  it('제목만으로 등록하면 기본값이 들어간다', async () => {
    const task = await create({ title: '  첫 업무  ' });
    expect(task).toMatchObject({
      title: '첫 업무', project: { name: 'A' }, type: { kind: 'other' }, status: { kind: 'todo' },
      assignee: { id: hana.id, isProjectMember: true }, dueDate: null, startedAt: null, completedAt: null, canEdit: true,
    });
  });
  it('마지막에 쓴 프로젝트가 기본값이 된다', async () => {
    await create({ title: 'b에 등록', projectId: b.id });
    expect((await create({ title: '이어서' })).project.name).toBe('B');
    expect((await hana.client.get('/me')).body.lastProjectId).toBe(b.id);
    await create({ title: '되돌림', projectId: a.id });
  });
  it('담당자를 비울 수 있다', async () => {
    expect((await create({ title: '주인 없음', assigneeId: null })).assignee).toBeNull();
  });
  it('멤버가 아닌 관리자가 등록하면 담당자를 비워 둔다', async () => {
    const me = (await admin.get('/me')).body.id;
    await admin.delete(`/projects/${b.id}/members/${me}`).expect(204);
    expect((await create({ title: '관리자 등록', projectId: b.id }, admin)).assignee).toBeNull();
  });
  it('등록할 프로젝트가 없으면 알려 준다', async () => {
    const lonely = await join(t.app, admin, 'lonely');
    expect((await lonely.client.post('/tasks', { title: 'x' }).expect(400)).body.fields).toHaveProperty('projectId');
  });
  it('제목이 비거나 날짜가 틀리면 400', async () => {
    const res = await hana.client.post('/tasks', { title: ' ', dueDate: '2027-02-30' }).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', fields: { title: '제목을 입력하세요.' } });
    expect(res.body.fields).toHaveProperty('dueDate');
    expect((await hana.client.post('/tasks', { title: '가\0나' }).expect(400)).body.fields).toHaveProperty('title');
    // 모양은 맞지만 DB에 없는 0년
    expect((await hana.client.post('/tasks', { title: 'x', dueDate: '0000-01-01' }).expect(400)).body.fields).toHaveProperty('dueDate');
  });
  it('다른 프로젝트의 상태·유형과 멤버 아닌 담당자는 400', async () => {
    const stranger = await join(t.app, admin, 'stranger');
    await hana.client.post('/tasks', { title: 'x', projectId: a.id, typeId: b.types[0]!.id }).expect(400);
    const task = await create({ title: '검사', projectId: a.id });
    const bad = { typeId: b.types[0]!.id, statusId: b.statuses[0]!.id, assigneeId: stranger.id };
    for (const [key, value] of Object.entries(bad)) {
      const res = await hana.client.patch(`/tasks/${task.id}`, { [key]: value }).expect(400);
      expect(res.body.fields).toHaveProperty(key);
    }
  });
});

describe('시작일과 완료일', () => {
  it('할 일 → 진행 중 → 완료 → 진행 중 → 할 일', async () => {
    let task = await create({ title: '흐름', projectId: a.id });
    task = await move(task, 'in_progress');
    const started = task.startedAt;
    expect(started).not.toBeNull();
    expect(task.completedAt).toBeNull();
    task = await move(task, 'done');
    expect(task.startedAt).toBe(started);
    expect(task.completedAt).not.toBeNull();
    task = await move(task, 'in_progress');
    expect(task).toMatchObject({ startedAt: started, completedAt: null });
    task = await move(task, 'todo');
    expect(task).toMatchObject({ startedAt: null, completedAt: null });
  });
  it('할 일에서 바로 완료하면 둘 다 기록한다', async () => {
    const task = await move(await create({ title: '바로', projectId: a.id }), 'done');
    expect(task.startedAt).toBe(task.completedAt);
    expect(task.startedAt).not.toBeNull();
  });
  it('직접 보낸 시작일은 무시한다', async () => {
    const task = await create({ title: '무시', projectId: a.id });
    const res = await hana.client.patch(`/tasks/${task.id}`, { startedAt: '2020-01-01T00:00:00Z' }).expect(200);
    expect(res.body.startedAt).toBeNull();
  });
});

describe('이력', () => {
  it('바뀐 값을 당시 이름으로 남기고, 같은 값이면 남기지 않는다', async () => {
    const task = await create({ title: '이력', projectId: a.id });
    const bug = a.types.find((x) => x.kind === 'bug')!.id;
    await hana.client.patch(`/tasks/${task.id}`, { typeId: bug, dueDate: '2027-01-05', assigneeId: null, description: '설명' }).expect(200);
    const same = (await hana.client.patch(`/tasks/${task.id}`, { typeId: bug, title: '이력' }).expect(200)).body as Task;
    const { items } = (await hana.client.get(`/tasks/${task.id}/activities`).expect(200)).body;
    expect(items).toHaveLength(2);
    expect(items[0].actor.name).toBe('이름 hana');
    expect(items[0].changes).toEqual(expect.arrayContaining([
      { field: 'type', from: '기타', to: '버그' },
      { field: 'dueDate', from: null, to: '2027-01-05' },
      { field: 'assignee', from: '이름 hana', to: null },
      { field: 'description', from: '', to: '설명' },
    ]));
    expect(items[1].action).toBe('task.created');
    expect(same.type.kind).toBe('bug');
  });
  it('동시에 다른 항목을 고쳐도 둘 다 남는다', async () => {
    const task = await create({ title: '동시', projectId: a.id });
    await Promise.all([
      hana.client.patch(`/tasks/${task.id}`, { title: '동시2' }).expect(200),
      admin.patch(`/tasks/${task.id}`, { dueDate: '2027-03-01' }).expect(200),
    ]);
    expect((await admin.get(`/tasks/${task.id}`)).body).toMatchObject({ title: '동시2', dueDate: '2027-03-01' });
  });
});

describe('목록', () => {
  it('마감일이 같거나 없는 업무가 50건을 넘어도 빠지거나 겹치지 않는다', async () => {
    const p = (await admin.post('/projects', { key: key(), name: '목록' })).body as ProjectDetail;
    const createdBy = (await admin.get('/me')).body.id;
    const base = { projectId: p.id, typeId: p.types[0]!.id, statusId: p.statuses[0]!.id, createdBy };
    const sameTime = new Date();
    await t.db.insert(tasks).values(Array.from({ length: 130 }, (_, i) => ({
      ...base, number: i + 1, title: `t${i}`, dueDate: i < 65 ? '2027-01-01' : null, createdAt: sameTime,
    })));
    const seen: Task[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const q: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const page: { items: Task[]; nextCursor: string | null } = (await admin.get(`/tasks?projectId=${p.id}${q}`).expect(200)).body;
      seen.push(...page.items);
      cursor = page.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen.map((x) => x.id)).size).toBe(130);
    expect(seen.findIndex((x) => x.dueDate === null)).toBe(65);
    await admin.get(`/tasks?projectId=${p.id}&cursor=broken`).expect(400);
  });
  it('내 업무는 내가 맡은 미완료만, 완료 보기는 최근 완료 순이다', async () => {
    const mine = await join(t.app, admin, 'mine', [a.id]);
    const one = await create({ title: '하나', projectId: a.id }, mine.client);
    const two = await create({ title: '둘', projectId: a.id, dueDate: '2027-01-01' }, mine.client);
    const three = await create({ title: '셋', projectId: a.id }, mine.client);
    const titles = async (q: string) => (await mine.client.get(`/tasks?assignee=me${q}`).expect(200)).body.items.map((x: Task) => x.title);
    expect(await titles('')).toEqual(['둘', '셋', '하나']);
    await move(one, 'done');
    await t.db.update(tasks).set({ completedAt: new Date(Date.now() - 60_000) }).where(eq(tasks.id, one.id));
    await move(three, 'done');
    expect(await titles('')).toEqual(['둘']);
    expect(await titles('&done=true')).toEqual(['셋', '하나']);
    expect(two.id).toBeTruthy();
  });
  it('프로젝트에서 빠진 사람은 담당자로 남되 표시가 바뀐다', async () => {
    const gone = await join(t.app, admin, 'gone', [a.id]);
    const task = await create({ title: '남은 일', projectId: a.id }, gone.client);
    await admin.delete(`/users/${gone.id}`).expect(204);
    const now = (await admin.get(`/tasks/${task.id}`).expect(200)).body as Task;
    expect(now.assignee).toMatchObject({ id: gone.id, isProjectMember: false });
    await admin.patch(`/tasks/${task.id}`, { title: '남은 일 2', assigneeId: gone.id }).expect(200);
  });
});
