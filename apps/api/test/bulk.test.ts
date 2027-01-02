import { weekEnd, type MyCounts, type Page, type ProjectBundles, type ProjectDetail, type Task } from '@ilgam/contract';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activityLogs } from '../src/db/schema.js';
import { seoulClock, SlackService } from '../src/projects/slack.service.js';
import { PushService } from '../src/push/push.service.js';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

const HOOK = 'https://hooks.slack.com/services/T000/B000/secretsecretABCD';
let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let duri: { client: Client; id: string };
let a: ProjectDetail;
let b: ProjectDetail;
let texts: string[] = [];
let pushes: { title: string; body: string; url: string }[] = [];

const settle = async () => { await t.app.get(SlackService).settle(); await t.app.get(PushService).settle(); };
beforeAll(async () => {
  t = await startApp(async (_, text) => { texts.push(text); }, async (_, payload) => { pushes.push(JSON.parse(payload)); });
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  b = (await admin.post('/projects', { key: key(), name: 'B' })).body;
  hana = await join(t.app, admin, 'hana', [a.id, b.id]);
  duri = await join(t.app, admin, 'duri', [a.id]);
  await admin.put(`/projects/${a.id}/slack`, { webhookUrl: HOOK }).expect(200);
  await duri.client.put('/push/subscription', { endpoint: 'https://fcm.googleapis.com/fcm/send/duri', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }).expect(204);
});
afterAll(() => t.app.close());
beforeEach(async () => { await settle(); texts = []; pushes = []; });

const make = async (title: string, body: object = {}) => (await hana.client.post('/tasks', { title, projectId: a.id, ...body }).expect(201)).body as Task;
const get = async (id: string) => (await hana.client.get(`/tasks/${id}`).expect(200)).body as Task;
const status = (project: ProjectDetail, kind: string) => project.statuses.find((s) => s.kind === kind)!.id;
const day = (offset: number) => new Date(Date.parse(seoulClock(new Date()).today) + offset * 86_400_000).toISOString().slice(0, 10);

describe('한 번에 바꾸기', () => {
  it('여러 프로젝트의 업무를 함께 바꾸고 업무마다 이력을 남긴다', async () => {
    const one = await make('하나');
    const two = await make('둘', { projectId: b.id });
    await hana.client.patch('/tasks', { tasks: [
      { id: one.id, statusId: status(a, 'in_progress'), dueDate: '2027-03-01' }, { id: two.id, statusId: status(b, 'done'), dueDate: null },
    ] }).expect(204);
    expect(await get(one.id)).toMatchObject({ status: { kind: 'in_progress' }, dueDate: '2027-03-01', startedAt: expect.any(String), completedAt: null });
    expect(await get(two.id)).toMatchObject({ status: { kind: 'done' }, completedAt: expect.any(String) });
    const logs = await t.db.select().from(activityLogs).where(and(eq(activityLogs.taskId, one.id), eq(activityLogs.action, 'task.updated')));
    expect(logs.map((log) => log.changes.map((change) => change.field))).toEqual([['status', 'dueDate']]);
  });
  it('하나라도 바꿀 수 없으면 아무것도 바꾸지 않는다', async () => {
    const one = await make('하나');
    const two = await make('둘');
    const gone = await make('지운 것');
    await hana.client.delete(`/tasks/${gone.id}`).expect(204);
    const done = { statusId: status(a, 'done') };
    await hana.client.patch('/tasks', { tasks: [{ id: one.id, ...done }, { id: gone.id, ...done }] }).expect(404);
    // 다른 프로젝트의 상태와 속하지 않은 사람
    // 뒤에서부터 바꾸므로, 잘못된 것을 맨 앞에 두어야 앞서 바꾼 업무까지 되돌아가는지 볼 수 있다.
    await hana.client.patch('/tasks', { tasks: [{ id: two.id, statusId: status(b, 'done') }, { id: one.id, ...done }] }).expect(400);
    const other = await make('B의 업무', { projectId: b.id });
    await hana.client.patch('/tasks', { tasks: [{ id: other.id, assigneeId: duri.id }, { id: one.id, ...done }] }).expect(400);
    // 볼 수 없는 프로젝트의 업무가 섞이면 있는지도 알리지 않는다.
    await duri.client.patch('/tasks', { tasks: [{ id: one.id, ...done }, { id: other.id, dueDate: null }] }).expect(404);
    expect([(await get(one.id)).status.kind, (await get(two.id)).status.kind]).toEqual(['todo', 'todo']);
  });
  it('보기만 하는 사람은 바꿀 수 없다', async () => {
    const open = (await admin.post('/projects', { key: key(), name: '공개', isPublic: true }).expect(201)).body as ProjectDetail;
    const task = (await admin.post('/tasks', { title: '공개 업무', projectId: open.id }).expect(201)).body as Task;
    await duri.client.patch('/tasks', { tasks: [{ id: task.id, dueDate: '2027-03-01' }] }).expect(403);
  });
  it('빈 목록, 겹친 업무, 너무 많은 업무는 400', async () => {
    const one = await make('하나');
    for (const tasks of [[], [{ id: one.id }, { id: one.id }], Array.from({ length: 101 }, () => ({ id: crypto.randomUUID() }))]) {
      expect((await hana.client.patch('/tasks', { tasks }).expect(400)).body.fields).toHaveProperty('tasks');
    }
  });
  it('옮겨 간 칸에서 먼저 적은 업무가 위에 놓인다', async () => {
    const list = [await make('위'), await make('가운데'), await make('아래')];
    await hana.client.patch('/tasks', { tasks: list.map(({ id }) => ({ id, statusId: status(a, 'in_progress') })) }).expect(204);
    const column = (await hana.client.get(`/tasks?projectId=${a.id}&column=${status(a, 'in_progress')}`).expect(200)).body as Page<Task>;
    expect(column.items.slice(0, 3).map((task) => task.title)).toEqual(['위', '가운데', '아래']);
  });
  it('여러 개를 배정하거나 완료하면 알림을 하나로 모은다', async () => {
    const list = [await make('하나'), await make('둘'), await make('셋')];
    await hana.client.patch('/tasks', { tasks: list.map(({ id }) => ({ id, assigneeId: duri.id })) }).expect(204);
    await settle();
    expect(pushes).toEqual([{ title: '이름 hana 님이 업무 3개를 배정했습니다', body: `${list[0]!.key} 하나 외 2개 · A`, url: '/' }]);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('이름 hana 님이 이름 duri 님에게 업무 3개를 배정했습니다 · A');
    expect(texts[0]!.split('\n')).toHaveLength(4);
    texts = [];
    await hana.client.patch('/tasks', { tasks: list.slice(0, 1).map(({ id }) => ({ id, statusId: status(a, 'done') })) }).expect(204);
    await settle();
    expect(texts[0]).toMatch(/^이름 hana 님이 업무를 완료했습니다\n/);
  });
  it('여러 프로젝트의 업무를 배정해도 기기 알림은 사람마다 하나다', async () => {
    const c = (await admin.post('/projects', { key: key(), name: 'C' }).expect(201)).body as ProjectDetail;
    await admin.put(`/projects/${c.id}/members/${duri.id}`, { role: 'member' }).expect(200);
    const list = [await make('하나'), (await admin.post('/tasks', { title: '둘', projectId: c.id }).expect(201)).body as Task];
    await settle();
    texts = []; pushes = [];
    await admin.patch('/tasks', { tasks: list.map(({ id }) => ({ id, assigneeId: duri.id })) }).expect(204);
    await settle();
    expect(pushes).toEqual([{ title: expect.stringContaining('님이 업무 2개를 배정했습니다'), body: `${list[0]!.key} 하나 외 1개 · A, C`, url: '/' }]);
    expect(texts).toHaveLength(1);
  });
  it('되돌리면 예전 자리로 돌아가고 다시 알리지 않는다', async () => {
    const p = (await admin.post('/projects', { key: key(), name: '자리' }).expect(201)).body as ProjectDetail;
    await admin.put(`/projects/${p.id}/slack`, { webhookUrl: HOOK }).expect(200);
    const list: Task[] = [];
    for (const title of ['라', '다', '나', '가']) list.unshift((await admin.post('/tasks', { title, projectId: p.id, assigneeId: null }).expect(201)).body);
    const column = async () => ((await admin.get(`/tasks?projectId=${p.id}&column=${status(p, 'todo')}`).expect(200)).body as Page<Task>).items.map((task) => task.title);
    const before = await column();
    const moved = [list[1]!, list[2]!];
    await admin.patch('/tasks', { tasks: moved.map(({ id }) => ({ id, statusId: status(p, 'in_progress') })) }).expect(204);
    expect(await column()).toHaveLength(2);
    await settle();
    texts = [];
    await admin.patch('/tasks', { undo: true, tasks: moved.map(({ id, order }) => ({ id, statusId: status(p, 'todo'), order })) }).expect(204);
    expect(await column()).toEqual(before);
    await settle();
    expect(texts).toEqual([]);
  });
  it('한 번에 바꾸기끼리, 카드 옮기기와 겹쳐도 멈추거나 500이 나지 않는다', async () => {
    const list = await Promise.all(Array.from({ length: 6 }, (_, i) => make(`겹침 ${i}`)));
    const columns = [status(a, 'todo'), status(a, 'in_progress')];
    for (let i = 0; i < 8; i++) {
      const statusId = columns[i % 2]!;
      const replies = await Promise.all([
        hana.client.patch('/tasks', { tasks: list.map(({ id }) => ({ id, statusId })) }),
        duri.client.patch('/tasks', { tasks: list.toReversed().map(({ id }) => ({ id, dueDate: day(i) })) }),
        admin.patch(`/tasks/${list[i % 6]!.id}`, { statusId, beforeId: null }),
        admin.patch(`/tasks/${list[(i + 1) % 6]!.id}`, { beforeId: list[(i + 2) % 6]!.id }),
      ]);
      expect(replies.slice(0, 2).map((reply) => reply.status)).toEqual([204, 204]);
      for (const reply of replies.slice(2)) expect([200, 400, 409]).toContain(reply.status);
    }
  });
});

describe('마감별 개수와 거르기', () => {
  it('이번 주는 일요일까지다', () => {
    expect(['2027-01-04', '2027-01-09', '2027-01-10', '2027-01-11'].map(weekEnd)).toEqual(['2027-01-10', '2027-01-10', '2027-01-10', '2027-01-17']);
  });
  it('내가 맡은 남은 업무만 세고, 거른 목록과 수가 같다', async () => {
    const me = await join(t.app, admin, 'sena', [a.id]);
    const mine = async (title: string, dueDate?: string) => (await me.client.post('/tasks', { title, projectId: a.id, ...(dueDate && { dueDate }) }).expect(201)).body as Task;
    await mine('지난 것', day(-3));
    await mine('오늘 것', day(0));
    await mine('먼 것', day(40));
    await mine('없는 것');
    for (let i = 1; i <= 6; i++) await mine(`${i}일 뒤`, day(i));
    const done = await mine('끝낸 것', day(-1));
    await me.client.patch(`/tasks/${done.id}`, { statusId: status(a, 'done') }).expect(200);
    const gone = await mine('지운 것', day(0));
    await me.client.delete(`/tasks/${gone.id}`).expect(204);
    const week = Math.round((Date.parse(weekEnd(day(0))) - Date.parse(day(0))) / 86_400_000);
    const counts = (await me.client.get('/tasks/mine').expect(200)).body as MyCounts;
    expect(counts).toEqual({ all: 10, late: 1, today: 1, week });
    for (const due of ['late', 'today', 'week'] as const) {
      expect(((await me.client.get(`/tasks?assignee=me&due=${due}`).expect(200)).body as Page<Task>).items).toHaveLength(counts[due]);
    }
    await me.client.get('/tasks?due=someday').expect(400);
    // 프로젝트에서 빠지면 볼 수 없는 업무이므로 세지 않는다.
    await admin.delete(`/projects/${a.id}/members/${me.id}`).expect(204);
    expect((await me.client.get('/tasks/mine').expect(200)).body).toEqual({ all: 0, late: 0, today: 0, week: 0 });
  });
});

describe('묶음별 개수', () => {
  it('볼 수 있는 모든 프로젝트의 묶음을 한꺼번에 준다', async () => {
    const bundle = (await hana.client.post(`/projects/${b.id}/bundles`, { name: '개편' }).expect(201)).body;
    const task = await make('묶음 업무', { projectId: b.id, bundleId: bundle.id });
    await hana.client.patch(`/tasks/${task.id}`, { statusId: status(b, 'done') }).expect(200);
    const all = (await hana.client.get('/projects/bundles').expect(200)).body as Page<ProjectBundles>;
    expect(all.items.map((list) => list.projectId)).toEqual(((await hana.client.get('/projects')).body as Page<{ id: string }>).items.map((p) => p.id));
    const { projectId, ...list } = all.items.find((each) => each.projectId === b.id)!;
    expect(list).toEqual((await hana.client.get(`/projects/${projectId}/bundles`).expect(200)).body);
    expect(list.items[0]).toMatchObject({ name: '개편', counts: { done: 1, todo: 0 } });
    expect(((await duri.client.get('/projects/bundles').expect(200)).body as Page<ProjectBundles>).items.map((each) => each.projectId)).not.toContain(b.id);
  });
  it('현황판 개수에서 묶음별 수는 묶음 조건을 빼고 센다', async () => {
    const p = (await admin.post('/projects', { key: key(), name: '개수' }).expect(201)).body as ProjectDetail;
    const bundle = (await admin.post(`/projects/${p.id}/bundles`, { name: '하나' }).expect(201)).body;
    await admin.post('/tasks', { title: '안', projectId: p.id, bundleId: bundle.id }).expect(201);
    await admin.post('/tasks', { title: '밖', projectId: p.id }).expect(201);
    const todo = status(p, 'todo');
    const summary = (await admin.get(`/projects/${p.id}/board?bundleId=${bundle.id}`).expect(200)).body;
    expect(summary.columns).toEqual([{ statusId: todo, count: 1 }]);
    expect(summary.bundles).toEqual(expect.arrayContaining([{ bundleId: bundle.id, statusId: todo, count: 1 }, { bundleId: null, statusId: todo, count: 1 }]));
  });
});
