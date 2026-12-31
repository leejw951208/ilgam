import type { ProjectDetail, PushMessage, Task } from '@ilgam/contract';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pushSubscriptions, sessions, users } from '../src/db/schema.js';
import { seoulClock } from '../src/projects/slack.service.js';
import { PushError, type PushTarget } from '../src/push/push-send.js';
import { PushService } from '../src/push/push.service.js';
import { adminClient, Client, join, PASSWORD, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let push: PushService;
let admin: Client;
let hana: { client: Client; id: string };
let duri: { client: Client; id: string };
let a: ProjectDetail;

/** 보낸 알림. 기기의 주소 끝부분으로 어느 기기인지 가린다. */
let sent: { to: string; message: PushMessage; subject: string }[] = [];
/** 이 기기로 보내면 알림을 보내 주는 곳이 이 코드로 거절한다. */
const refuse = new Map<string, number | null>();

const device = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
const listen = (c: Client, name: string) => c.put('/push/subscription', device(name)).expect(204);
const delivered = async () => {
  await push.settle();
  return sent.map(({ to, message }) => `${to}: ${message.title} | ${message.body} | ${message.url}`);
};
const task = async (body: object, c: Client = admin) => (await c.post('/tasks', { projectId: a.id, ...body }).expect(201)).body as Task;

beforeAll(async () => {
  t = await startApp(undefined, async (target: PushTarget, payload, keys, subject) => {
    const to = target.endpoint.split('/').at(-1)!;
    if (refuse.has(to)) throw new PushError(refuse.get(to)!);
    expect(keys.publicKey).toMatch(/^[A-Za-z0-9_-]{80,100}$/);
    sent.push({ to, message: JSON.parse(payload), subject });
  });
  push = t.app.get(PushService);
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  hana = await join(t.app, admin, 'hana', [a.id]);
  duri = await join(t.app, admin, 'duri', [a.id]);
  await listen(hana.client, 'hana-phone');
});
afterAll(() => t.app.close());
beforeEach(async () => {
  await push.settle();
  sent = [];
  refuse.clear();
});

describe('기기 등록', () => {
  it('공개 키는 늘 같고, 로그인해야 받는다', async () => {
    const first = (await hana.client.get('/push/key').expect(200)).body.publicKey;
    expect(first).toMatch(/^[A-Za-z0-9_-]{80,100}$/);
    expect((await duri.client.get('/push/key').expect(200)).body.publicKey).toBe(first);
    await new Client(t.app).get('/push/key').expect(401);
  });
  it('브라우저 회사의 주소가 아니거나 값이 틀리면 400', async () => {
    const ok = device('x');
    for (const endpoint of ['http://fcm.googleapis.com/fcm/send/x', 'https://example.com/push', 'https://fcm.googleapis.com.evil.test/x', 'https://127.0.0.1/x', 'https://user:pw@fcm.googleapis.com/x', 'not a url']) {
      expect((await duri.client.put('/push/subscription', { ...ok, endpoint }).expect(400)).body.fields).toHaveProperty('endpoint');
    }
    await duri.client.put('/push/subscription', { ...ok, keys: { p256dh: 'short', auth: ok.keys.auth } }).expect(400);
    await duri.client.put('/push/subscription', { endpoint: ok.endpoint }).expect(400);
    for (const endpoint of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) {
      await duri.client.put('/push/subscription', { ...ok, endpoint }).expect(204);
    }
    await duri.client.delete('/push/subscription').send({ endpoint: 'https://wns2-par02p.notify.windows.com/w/?token=x' }).set('Origin', 'http://localhost:3000').expect(204);
  });
  it('한 로그인에 기기 하나만 남고, 같은 요청이 겹쳐도 오류가 없다', async () => {
    const c = new Client(t.app);
    await c.login('duri', PASSWORD).expect(200);
    await Promise.all(Array.from({ length: 6 }, (_, i) => c.put('/push/subscription', device(i % 2 ? 'same' : `other-${i}`)).expect(204)));
    await c.put('/push/subscription', device('duri-final')).expect(204);
    const rows = await t.db.select({ endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions);
    expect(rows.filter((row) => /same|other|duri-final/.test(row.endpoint)).map((row) => row.endpoint.split('/').at(-1))).toEqual(['duri-final']);
    await c.post('/auth/logout').expect(204);
  });
  it('남의 기기 주소로는 끌 수 없다', async () => {
    await duri.client.delete('/push/subscription').send({ endpoint: device('hana-phone').endpoint }).set('Origin', 'http://localhost:3000').expect(204);
    await task({ title: '아직 받는다', assigneeId: hana.id });
    expect(await delivered()).toHaveLength(1);
  });
  it('시험 알림은 이 기기로만 가고, 받는 기기가 없으면 알려 준다', async () => {
    await hana.client.post('/push/test').expect(204);
    expect(await delivered()).toEqual(['hana-phone: 일감 시험 알림 | 이 기기에서 알림을 받을 수 있습니다. | /settings']);
    expect((await admin.post('/push/test').expect(409)).body.code).toBe('CONFLICT');
    refuse.set('hana-phone', 500);
    expect((await hana.client.post('/push/test').expect(502)).body.code).toBe('PUSH_FAILED');
  });
});

describe('배정 알림', () => {
  it('다른 사람이 맡기면 맡은 사람의 기기로 간다', async () => {
    const created = await task({ title: '배정 업무', assigneeId: hana.id });
    expect(await delivered()).toEqual([`hana-phone: ${'관리자'.length ? (await admin.get('/me')).body.name : ''} 님이 업무를 배정했습니다 | ${created.key} 배정 업무 · A | /tasks/${created.id}`]);
    expect(sent[0]!.subject).toBe('mailto:ilgam@localhost');
  });
  it('스스로 맡거나, 알림을 켜지 않은 사람에게 맡기면 가지 않는다', async () => {
    await task({ title: '내가 맡음' }, hana.client);
    const mine = await task({ title: '나중에 내가', assigneeId: null });
    await hana.client.patch(`/tasks/${mine.id}`, { assigneeId: hana.id }).expect(200);
    await task({ title: '두리에게', assigneeId: duri.id });
    expect(await delivered()).toEqual([]);
  });
  it('담당자를 바꾸면 새로 맡은 사람에게 간다', async () => {
    const moved = await task({ title: '옮길 업무', assigneeId: duri.id });
    await duri.client.patch(`/tasks/${moved.id}`, { assigneeId: hana.id }).expect(200);
    expect(await delivered()).toEqual([`hana-phone: 이름 duri 님이 업무를 배정했습니다 | ${moved.key} 옮길 업무 · A | /tasks/${moved.id}`]);
  });
  it('여러 기기에 모두 보내고, 한 기기가 실패해도 업무 저장과 다른 기기에는 영향이 없다', async () => {
    const tablet = new Client(t.app);
    await tablet.login('hana', PASSWORD).expect(200);
    await listen(tablet, 'hana-tablet');
    refuse.set('hana-phone', 500);
    await task({ title: '두 기기', assigneeId: hana.id });
    expect((await delivered()).map((line) => line.split(':')[0])).toEqual(['hana-tablet']);
    refuse.clear();
    sent = [];
    // 로그아웃하면 그 기기로는 가지 않는다.
    await tablet.post('/auth/logout').expect(204);
    await task({ title: '한 기기', assigneeId: hana.id });
    expect((await delivered()).map((line) => line.split(':')[0])).toEqual(['hana-phone']);
  });
  it('기기에서 알림을 꺼서 구독이 없어졌으면 지우고 다시 보내지 않는다', async () => {
    const old = new Client(t.app);
    await old.login('hana', PASSWORD).expect(200);
    await listen(old, 'hana-old');
    refuse.set('hana-old', 410);
    await task({ title: '없어진 기기', assigneeId: hana.id });
    await push.settle();
    expect(await t.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, device('hana-old').endpoint))).toEqual([]);
    expect((await old.post('/push/test').expect(409)).body.code).toBe('CONFLICT');
  });
});

describe('댓글 알림', () => {
  it('내가 맡은 업무에 남이 댓글을 달면 온다. 긴 댓글은 줄여서 보낸다', async () => {
    const mine = await task({ title: '댓글 받을 업무', assigneeId: hana.id });
    sent = [];
    await push.settle();
    sent = [];
    await duri.client.post(`/tasks/${mine.id}/comments`, { body: '확인\n부탁합니다' }).expect(201);
    expect(await delivered()).toEqual([`hana-phone: 이름 duri 님이 댓글을 달았습니다 | ${mine.key} 댓글 받을 업무: 확인 부탁합니다 | /tasks/${mine.id}`]);
    sent = [];
    await duri.client.post(`/tasks/${mine.id}/comments`, { body: '가'.repeat(5000) }).expect(201);
    await push.settle();
    expect(sent[0]!.message.body.length).toBe(300);
    expect(Buffer.byteLength(JSON.stringify(sent[0]!.message))).toBeLessThan(3000);
  });
  it('내 업무에 내가 쓴 댓글과, 맡은 사람이 없는 업무의 댓글은 알리지 않는다', async () => {
    const mine = await task({ title: '혼잣말', assigneeId: hana.id });
    const nobody = await task({ title: '주인 없음', assigneeId: null });
    await push.settle();
    sent = [];
    await hana.client.post(`/tasks/${mine.id}/comments`, { body: '내가 씀' }).expect(201);
    await duri.client.post(`/tasks/${nobody.id}/comments`, { body: '아무도 없음' }).expect(201);
    expect(await delivered()).toEqual([]);
  });
  it('프로젝트에서 빠진 사람에게는 알리지 않는다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { key: key(), name: '빠질 곳' })).body;
    const gone = await join(t.app, admin, 'gone', [p.id]);
    await listen(gone.client, 'gone-phone');
    const left = await task({ title: '두고 간 업무', projectId: p.id, assigneeId: gone.id });
    await push.settle();
    sent = [];
    await admin.delete(`/projects/${p.id}/members/${gone.id}`).expect(204);
    await admin.post(`/tasks/${left.id}/comments`, { body: '보이면 안 됨' }).expect(201);
    expect(await delivered()).toEqual([]);
  });
});

describe('마감 전날 알림', () => {
  // 로그인이 끝나기 전의 날짜여야 하므로 오늘을 기준으로 잡는다. at은 다가오는 한국 시간 오전 9시다.
  const DAY = 86_400_000;
  const at = new Date(Math.ceil(Date.now() / DAY) * DAY);
  const before = new Date(at.getTime() - 60_000);
  /** at에서 n일 뒤의 한국 날짜 */
  const day = (n: number) => seoulClock(new Date(at.getTime() + n * DAY)).today;
  const label = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`;

  it('오전 9시에 내일 마감인 내 업무를 모아 한 번만 보낸다', async () => {
    await t.db.update(users).set({ duePushedOn: null });
    const due: Task[] = [];
    for (const title of ['하나', '둘', '셋', '넷']) due.push(await task({ title: `내일 ${title}`, assigneeId: hana.id, dueDate: day(1) }));
    await task({ title: '모레', assigneeId: hana.id, dueDate: day(2) });
    await task({ title: '두리 것', assigneeId: duri.id, dueDate: day(1) });
    const done = await task({ title: '끝낸 것', assigneeId: hana.id, dueDate: day(1) });
    await admin.patch(`/tasks/${done.id}`, { statusId: a.statuses.find((s) => s.kind === 'done')!.id }).expect(200);
    const trashed = await task({ title: '지운 것', assigneeId: hana.id, dueDate: day(1) });
    await admin.delete(`/tasks/${trashed.id}`).expect(204);
    await push.settle();
    sent = [];

    await push.remindDue(before);
    expect(await delivered()).toEqual([]);
    await Promise.all([push.remindDue(at), push.remindDue(at)]);
    await push.remindDue(new Date(at.getTime() + 3_600_000));
    expect(await delivered()).toEqual([`hana-phone: 내일(${label(day(1))}) 마감인 업무 4개 | ${due[0]!.key} 내일 하나, ${due[1]!.key} 내일 둘, ${due[2]!.key} 내일 셋 외 1개 | /`]);
  });
  it('다음 날에는 다시 보내고, 한 건이면 그 업무를 연다', async () => {
    const only = await task({ title: '사흘 뒤', assigneeId: hana.id, dueDate: day(3) });
    await push.settle();
    sent = [];
    await push.remindDue(new Date(at.getTime() + 2 * DAY + 1_800_000));
    expect(await delivered()).toEqual([`hana-phone: 내일(${label(day(3))}) 마감인 업무 1개 | ${only.key} 사흘 뒤 | /tasks/${only.id}`]);
  });
  it('맡은 뒤에 프로젝트에서 빠져 볼 수 없게 된 업무는 알리지 않는다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { key: key(), name: '마감 전에 빠질 곳' })).body;
    const away = await join(t.app, admin, 'away', [p.id]);
    await listen(away.client, 'away-phone');
    await task({ title: '두고 간 마감', projectId: p.id, assigneeId: away.id, dueDate: day(4) });
    await admin.delete(`/projects/${p.id}/members/${away.id}`).expect(204);
    await push.settle();
    sent = [];
    await push.remindDue(new Date(at.getTime() + 3 * DAY));
    expect((await delivered()).filter((line) => line.startsWith('away-phone'))).toEqual([]);
  });
  it('이미 받고 있던 사람은 알림 시각이 지난 뒤 앱을 다시 열어도 그날 알림을 받는다', async () => {
    const early = await join(t.app, admin, 'early', [a.id]);
    await listen(early.client, 'early-phone');
    await t.db.update(users).set({ duePushedOn: null }).where(eq(users.id, early.id));
    await task({ title: '일찍 켠 사람의 업무', assigneeId: early.id, dueDate: day(9) });
    const [session] = await t.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, early.id));
    const justAfter = new Date(at.getTime() + 8 * DAY + 20_000);
    // 앱을 열면 같은 기기를 다시 적는다. 다른 기기를 새로 켜도 마찬가지다.
    await push.subscribe(session!.id, early.id, { endpoint: device('early-phone').endpoint, ...device('early-phone').keys }, justAfter);
    const tablet = new Client(t.app);
    await tablet.login('early', PASSWORD).expect(200);
    const [second] = await t.db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.userId, early.id), ne(sessions.id, session!.id)));
    await push.subscribe(second!.id, early.id, { endpoint: device('early-tablet').endpoint, ...device('early-tablet').keys }, justAfter);
    await push.settle();
    sent = [];
    await push.remindDue(new Date(justAfter.getTime() + 30_000));
    expect((await delivered()).filter((line) => line.startsWith('early-')).map((line) => line.split(':')[0]).sort()).toEqual(['early-phone', 'early-tablet']);
  });
  it('로그인이 끝났거나 내보내진 사람의 기기로는 가지 않는다', async () => {
    const stale = await join(t.app, admin, 'stale', [a.id]);
    await listen(stale.client, 'stale-phone');
    const left = await join(t.app, admin, 'left', [a.id]);
    await listen(left.client, 'left-phone');
    await t.db.update(users).set({ duePushedOn: null }).where(inArray(users.id, [stale.id, left.id]));
    const mine = await task({ title: '끝난 로그인', assigneeId: stale.id, dueDate: day(11) });
    const theirs = await task({ title: '내보내진 사람', assigneeId: left.id, dueDate: day(11) });
    await push.settle();
    sent = [];
    // 로그인 기한이 지났고, 한 사람은 로그인 기록이 남은 채로 내보내졌다.
    await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.userId, stale.id));
    await t.db.update(users).set({ deactivatedAt: new Date() }).where(eq(users.id, left.id));
    await admin.post(`/tasks/${mine.id}/comments`, { body: '가면 안 됨' }).expect(201);
    await admin.post(`/tasks/${theirs.id}/comments`, { body: '가면 안 됨' }).expect(201);
    await push.remindDue(new Date(at.getTime() + 10 * DAY));
    expect((await delivered()).filter((line) => /^(stale|left)-/.test(line))).toEqual([]);
  });
  it('알림 시각이 지난 뒤에 켠 기기에는 그날 알림을 뒤늦게 보내지 않고, 다음 날부터 보낸다', async () => {
    const late = await join(t.app, admin, 'late', [a.id]);
    await task({ title: '늦게 켠 사람의 업무', assigneeId: late.id, dueDate: day(6) });
    await task({ title: '그다음 날 업무', assigneeId: late.id, dueDate: day(7) });
    const [session] = await t.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, late.id));
    const noon = new Date(at.getTime() + 5 * DAY + 3 * 3_600_000);
    await push.subscribe(session!.id, late.id, { endpoint: device('late-phone').endpoint, ...device('late-phone').keys }, noon);
    await push.settle();
    sent = [];
    await push.remindDue(new Date(noon.getTime() + 60_000));
    expect((await delivered()).filter((line) => line.startsWith('late-phone'))).toEqual([]);
    await push.remindDue(new Date(at.getTime() + 6 * DAY));
    expect((await delivered()).filter((line) => line.startsWith('late-phone'))).toHaveLength(1);
  });
});
