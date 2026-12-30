import type { Holiday } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, Client, join, startApp, type TestApp } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: Client;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  hana = (await join(t.app, admin, 'hana')).client;
});
afterAll(() => t.app.close());

const list = async (client: Client) => (await client.get('/holidays').expect(200)).body.items as Holiday[];
const last = async () => (await admin.get('/activities').expect(200)).body.items[0];

describe('임시공휴일', () => {
  it('관리자가 추가하면 멤버도 날짜순으로 보고, 이력에 남는다', async () => {
    await admin.post('/holidays', { date: '2027-10-05', name: ' 임시공휴일 ' }).expect(201);
    await admin.post('/holidays', { date: '2027-05-04', name: '징검다리' }).expect(201);
    expect((await list(hana)).map((h) => [h.date, h.name])).toEqual([['2027-05-04', '징검다리'], ['2027-10-05', '임시공휴일']]);
    expect(await last()).toMatchObject({ action: 'holiday.created', changes: [{ field: 'holiday', from: null, to: '2027-05-04 징검다리' }] });
  });
  it('같은 날짜, 없는 날짜, 빈 이름은 추가할 수 없다', async () => {
    expect((await admin.post('/holidays', { date: '2027-10-05', name: '또' }).expect(400)).body.fields).toHaveProperty('date');
    expect((await admin.post('/holidays', { date: '2027-02-30', name: '없는 날' }).expect(400)).body.fields).toHaveProperty('date');
    expect((await admin.post('/holidays', { date: '2027-10-06', name: ' ' }).expect(400)).body.fields).toHaveProperty('name');
  });
  it('관리자가 지우면 이력에 남고, 다시 지우면 404', async () => {
    const [first] = await list(admin);
    await admin.delete(`/holidays/${first!.id}`).expect(204);
    expect(await last()).toMatchObject({ action: 'holiday.deleted', changes: [{ field: 'holiday', from: '2027-05-04 징검다리', to: null }] });
    await admin.delete(`/holidays/${first!.id}`).expect(404);
    expect(await list(admin)).toHaveLength(1);
  });
  it('멤버는 추가하거나 지울 수 없고, 로그인하지 않으면 볼 수 없다', async () => {
    const [first] = await list(hana);
    await hana.post('/holidays', { date: '2027-11-01', name: 'x' }).expect(403);
    await hana.delete(`/holidays/${first!.id}`).expect(403);
    await new Client(t.app).get('/holidays').expect(401);
  });
});
