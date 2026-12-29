import type { ProjectDetail } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, type Client, join, startApp, type TestApp } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let seo: { client: Client; id: string };
let outsider: { client: Client; id: string };
let p: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  p = (await admin.post('/projects', { name: 'A' })).body;
  hana = await join(t.app, admin, 'hana', [p.id]);
  seo = await join(t.app, admin, 'seo', [p.id]);
  outsider = await join(t.app, admin, 'outsider');
});
afterAll(() => t.app.close());

const unread = async (c: Client) => (await c.get(`/projects/${p.id}/activities/unread`).expect(200)).body.count as number;
const seen = (c: Client) => c.post(`/projects/${p.id}/activities/seen`).expect(204);

describe('프로젝트 새 소식', () => {
  it('확인한 뒤에 다른 사람이 바꾼 것만 센다', async () => {
    await seen(hana.client);
    await seen(seo.client);
    expect(await unread(hana.client)).toBe(0);
    await hana.client.post(`/projects/${p.id}/bundles`, { name: '메인 화면' }).expect(201);
    expect(await unread(hana.client)).toBe(0);
    expect(await unread(seo.client)).toBe(1);
    await admin.post(`/projects/${p.id}/statuses`, { name: '검토' }).expect(201);
    expect(await unread(hana.client)).toBe(1);
    expect(await unread(seo.client)).toBe(2);
  });
  it('확인하면 0이 되고, 그 뒤의 변경부터 다시 센다', async () => {
    await seen(seo.client);
    expect(await unread(seo.client)).toBe(0);
    expect((await seo.client.get(`/projects/${p.id}/activities/unread`).expect(200)).body.seenId).toBeGreaterThan(0);
    expect(await unread(hana.client)).toBe(1);
    const task = (await hana.client.post('/tasks', { title: '지울 업무', projectId: p.id }).expect(201)).body;
    expect(await unread(seo.client)).toBe(0);
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    expect(await unread(seo.client)).toBe(1);
  });
  it('한 번도 확인하지 않았으면 다른 사람이 바꾼 것을 모두 센다', async () => {
    const late = await join(t.app, admin, 'late', [p.id]);
    expect(await unread(late.client)).toBeGreaterThanOrEqual(3);
  });
  it('볼 수 없는 프로젝트는 404', async () => {
    await outsider.client.get(`/projects/${p.id}/activities/unread`).expect(404);
    await outsider.client.post(`/projects/${p.id}/activities/seen`).expect(404);
  });
});
