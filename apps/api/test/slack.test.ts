import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProjectDetail, Task } from '@ilgam/contract';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activityLogs, projectSlack } from '../src/db/schema.js';
import { sendToSlack, SlackError } from '../src/projects/slack-send.js';
import { passedDue, SlackService } from '../src/projects/slack.service.js';
import { adminClient, type Client, join, ORIGIN, startApp, type TestApp, key } from './helpers.js';

const HOOK = 'https://hooks.slack.com/services/T000/B000/secretsecretABCD';
let t: TestApp;
let slack: SlackService;
let admin: Client;
let manager: { client: Client; id: string };
let member: { client: Client; id: string };
let p: ProjectDetail;
let sent: { url: string; text: string }[] = [];
let answer: () => Promise<void> = async () => {};

beforeAll(async () => {
  t = await startApp(async (url, text) => { sent.push({ url, text }); await answer(); });
  slack = t.app.get(SlackService);
  admin = await adminClient(t.app);
  p = (await admin.post('/projects', { key: key(), name: 'A&B' })).body;
  manager = await join(t.app, admin, 'manager', [p.id]);
  member = await join(t.app, admin, 'member', [p.id]);
  await admin.put(`/projects/${p.id}/members/${manager.id}`, { role: 'manager' }).expect(200);
});
afterAll(() => t.app.close());
beforeEach(async () => { await slack.settle(); sent = []; answer = async () => {}; });

const url = (path = '') => `/projects/${p.id}/slack${path}`;
const status = (kind: string) => p.statuses.find((s) => s.kind === kind)!.id;
const add = async (body: object) => (await member.client.post('/tasks', { projectId: p.id, ...body }).expect(201)).body as Task;
const texts = async () => { await slack.settle(); return sent.map((x) => x.text); };
const link = (task: Task, title = task.title) => `<${ORIGIN}/tasks/${task.id}|${task.key} ${title}>`;

describe('웹훅 설정', () => {
  it('프로젝트 관리자만 다루고, 주소는 어디에도 그대로 나오지 않는다', async () => {
    expect((await manager.client.get(url()).expect(200)).body).toEqual({ webhook: null });
    expect((await manager.client.post(url('/test')).expect(400)).body.fields).toHaveProperty('webhookUrl');
    await member.client.get(url()).expect(403);
    await member.client.put(url(), { webhookUrl: HOOK }).expect(403);
    await member.client.post(url('/test')).expect(403);
    await member.client.delete(url()).expect(403);

    const masked = { webhook: 'https://hooks.slack.com/services/…ABCD' };
    expect((await manager.client.put(url(), { webhookUrl: ` ${HOOK} ` }).expect(200)).body).toEqual(masked);
    expect((await manager.client.get(url()).expect(200)).body).toEqual(masked);
    await manager.client.put(url(), { webhookUrl: HOOK }).expect(200);
    await manager.client.put(url(), { webhookUrl: HOOK.replace('T000', 'T111') }).expect(200);
    await manager.client.put(url(), { webhookUrl: HOOK }).expect(200);
    await manager.client.delete(url()).expect(204);
    await manager.client.delete(url()).expect(404);
    await manager.client.put(url(), { webhookUrl: HOOK }).expect(200);

    const logs = await t.db.select().from(activityLogs).where(eq(activityLogs.projectId, p.id));
    expect(logs.map((x) => x.action).filter((x) => x.startsWith('slack.'))).toEqual(['slack.connected', 'slack.changed', 'slack.changed', 'slack.removed', 'slack.connected']);
    expect(JSON.stringify([logs, (await admin.get(`/projects/${p.id}`)).body, (await admin.get('/news')).body])).not.toContain('secretsecret');
  });
  it.each([
    'http://hooks.slack.com/services/T000/B000/secretsecret', 'https://hooks.slack.com.evil.test/services/T000/B000/secretsecret',
    'https://hooks.slack.com@evil.test/services/T000/B000/secretsecret', 'https://hooks.slack.com/services/../../x', 'https://evil.test/', HOOK + '?a=1', '',
  ])('Slack 웹훅이 아닌 주소는 받지 않는다: %s', async (webhookUrl) => {
    expect((await manager.client.put(url(), { webhookUrl }).expect(400)).body.fields).toHaveProperty('webhookUrl');
  });
  it('시험 발송의 성공과 실패를 알린다', async () => {
    await manager.client.post(url('/test')).expect(204);
    expect(sent).toEqual([{ url: HOOK, text: '일감에서 보낸 시험 알림입니다 · A&amp;B' }]);
    answer = async () => { throw new SlackError(404); };
    const refused = (await manager.client.post(url('/test')).expect(502)).body;
    expect(refused).toMatchObject({ code: 'SLACK_FAILED' });
    expect(refused.message).toContain('404');
    answer = async () => { throw new SlackError(null); };
    expect((await manager.client.post(url('/test')).expect(502)).body.message).toContain('연결할 수 없습니다');
  });
});

describe('배정과 완료', () => {
  it('다른 사람에게 배정할 때만 알리고, 제목은 Slack 문법으로 읽히지 않게 한다', async () => {
    const mine = await add({ title: '내 일' });
    await add({ title: '담당자 없음', assigneeId: null });
    expect(await texts()).toEqual([]);
    const made = await add({ title: '<!channel> a&b\n둘째 줄', assigneeId: manager.id });
    expect(await texts()).toEqual([`이름 member 님이 이름 manager 님에게 업무를 배정했습니다\n${link(made, '&lt;!channel&gt; a&amp;b 둘째 줄')} · A&amp;B`]);
    sent = [];
    await member.client.patch(`/tasks/${mine.id}`, { assigneeId: manager.id }).expect(200);
    expect(await texts()).toHaveLength(1);
    await member.client.patch(`/tasks/${mine.id}`, { assigneeId: manager.id }).expect(200);
    await member.client.patch(`/tasks/${mine.id}`, { assigneeId: null }).expect(200);
    await member.client.patch(`/tasks/${mine.id}`, { assigneeId: member.id }).expect(200);
    expect(await texts()).toHaveLength(1);
  });
  it('완료로 바뀔 때만 알리고, 배정과 함께 바꾸면 한 글로 보낸다', async () => {
    const task = await add({ title: '끝낼 일' });
    await member.client.patch(`/tasks/${task.id}`, { statusId: status('in_progress') }).expect(200);
    expect(await texts()).toEqual([]);
    await member.client.patch(`/tasks/${task.id}`, { statusId: status('done') }).expect(200);
    await member.client.patch(`/tasks/${task.id}`, { statusId: status('done'), title: '끝낸 일' }).expect(200);
    expect(await texts()).toEqual([`이름 member 님이 업무를 완료했습니다\n${link(task)} · A&amp;B`]);
    const both = await add({ title: '둘 다' });
    sent = [];
    await member.client.patch(`/tasks/${both.id}`, { statusId: status('done'), assigneeId: manager.id }).expect(200);
    expect(await texts()).toEqual([`이름 member 님이 이름 manager 님에게 업무를 배정했습니다\n이름 member 님이 업무를 완료했습니다\n${link(both)} · A&amp;B`]);
  });
  it('저장이 되지 않으면 알리지 않고, Slack이 늦거나 실패해도 저장은 된다', async () => {
    await member.client.post('/tasks', { projectId: p.id, title: '실패', assigneeId: crypto.randomUUID() }).expect(400);
    expect(await texts()).toEqual([]);
    let release = () => {};
    answer = () => new Promise((_, reject) => { release = () => reject(new SlackError(500)); });
    const task = await add({ title: '저장됨', assigneeId: manager.id });
    await expect.poll(() => sent.length).toBe(1);
    release();
    await slack.settle();
    await member.client.get(`/tasks/${task.id}`).expect(200);
  });
  it('상태를 제거하며 한꺼번에 완료로 옮기면 한 번만, 휴지통은 빼고 세어 알린다', async () => {
    const review = (await manager.client.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201)).body as { id: string };
    const list = [await add({ title: '1' }), await add({ title: '2' }), await add({ title: '3' })];
    for (const task of list) await member.client.patch(`/tasks/${task.id}`, { statusId: review.id }).expect(200);
    await member.client.delete(`/tasks/${list[2]!.id}`).expect(204);
    await manager.client.delete(`/projects/${p.id}/statuses/${review.id}?moveTo=${status('done')}`).expect(204);
    expect(await texts()).toEqual(['이름 manager 님이 상태를 제거하면서 업무 2개를 완료로 옮겼습니다 · A&amp;B']);
  });
});

describe('마감 전날', () => {
  const at = (iso: string) => slack.remindDue(new Date(iso));
  const reset = () => t.db.update(projectSlack).set({ dueSentOn: null });

  it('오전 9시부터 하루 한 번, 내일 마감인 남은 업무만 모아 보낸다', async () => {
    await reset();
    const one = await add({ title: '남은 일', dueDate: '2031-01-05' });
    const two = await add({ title: '맡을 사람 없음', dueDate: '2031-01-05', assigneeId: null });
    const done = await add({ title: '끝남', dueDate: '2031-01-05' });
    await member.client.patch(`/tasks/${done.id}`, { statusId: status('done') }).expect(200);
    const trashed = await add({ title: '지움', dueDate: '2031-01-05' });
    await member.client.delete(`/tasks/${trashed.id}`).expect(204);
    await add({ title: '모레', dueDate: '2031-01-06' });
    await slack.settle();
    sent = [];
    await at('2031-01-03T23:59:59Z'); // 한국 시간 1월 4일 08:59
    expect(await texts()).toEqual([]);
    await Promise.all([at('2031-01-04T00:00:00Z'), at('2031-01-04T00:00:00Z')]);
    await at('2031-01-04T10:00:00Z');
    expect(await texts()).toEqual([`내일(1월 5일) 마감인 업무 2개 · A&amp;B\n• ${link(one)} · 이름 member\n• ${link(two)} · 담당자 없음`]);
    await at('2031-01-05T00:00:00Z');
    expect(await texts()).toHaveLength(2);
  });
  it('9시를 놓쳤으면 그날 안에 보내고, 마감이 없으면 보내지 않은 채 그날을 마친다', async () => {
    await reset();
    await at('2031-01-04T14:59:00Z'); // 한국 시간 23:59
    expect(await texts()).toHaveLength(1);
    await at('2031-02-01T00:00:00Z');
    await add({ title: '뒤늦게 넣음', dueDate: '2031-02-02' });
    await at('2031-02-01T01:00:00Z');
    expect(await texts()).toHaveLength(1);
  });
  it('20개가 넘으면 나머지는 수만 적는다', async () => {
    await reset();
    for (let i = 0; i < 21; i += 1) await add({ title: `업무 ${i}`, dueDate: '2031-03-02' });
    await at('2031-03-01T00:00:00Z');
    const lines = (await texts())[0]!.split('\n');
    expect(lines).toHaveLength(22);
    expect(lines.at(-1)).toBe('외 1개');
  });
  it('9시가 지나 연결하면 그날 알림은 건너뛴다', () => {
    expect(passedDue(new Date('2031-01-03T23:59:00Z'))).toBeNull();
    expect(passedDue(new Date('2031-01-04T00:00:00Z'))).toBe('2031-01-04');
  });
});

describe('발송', () => {
  const got: string[] = [];
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/slow') return;
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        got.push(req.url + body);
        if (req.url === '/move') res.writeHead(302, { Location: '/ok' }).end();
        else res.writeHead(req.url === '/ok' ? 200 : 404).end('no_service');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  it('글을 보내고, 거절, 리다이렉트, 시간 초과는 주소 없는 오류로 알린다', async () => {
    await sendToSlack(`${base}/ok`, '안녕');
    expect(JSON.parse(got[0]!.slice(3))).toMatchObject({ text: '안녕' });
    await expect(sendToSlack(`${base}/gone`, 'x')).rejects.toMatchObject({ status: 404 });
    await expect(sendToSlack(`${base}/move`, 'x')).rejects.toMatchObject({ status: 302 });
    expect(got.filter((x) => x.startsWith('/ok'))).toHaveLength(1);
    const slow = await sendToSlack(`${base}/slow`, 'x', 50).catch((error: unknown) => error);
    expect(slow).toMatchObject({ status: null });
    expect(String(slow) + (slow as Error).stack).not.toContain(base);
  });
});
