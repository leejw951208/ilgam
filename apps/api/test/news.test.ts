import type { Activity, ProjectDetail } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let seo: { client: Client; id: string };
let outsider: { client: Client; id: string };
let a: ProjectDetail;
let b: ProjectDetail;
let open: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  b = (await admin.post('/projects', { key: key(), name: 'B' })).body;
  open = (await admin.post('/projects', { key: key(), name: '공개', isPublic: true })).body;
  hana = await join(t.app, admin, 'hana', [a.id, b.id]);
  seo = await join(t.app, admin, 'seo', [a.id]);
  outsider = await join(t.app, admin, 'outsider');
});
afterAll(() => t.app.close());

const unread = async (c: Client) => (await c.get('/news/unread').expect(200)).body as { count: number; seenId: number };
const seen = (c: Client) => c.post('/news/seen').expect(204);
const news = async (c: Client, query = '') => (await c.get(`/news${query}`).expect(200)).body as { items: Activity[]; nextCursor: string | null };
const bundle = (c: Client, p: ProjectDetail, name: string) => c.post(`/projects/${p.id}/bundles`, { name }).expect(201);

describe('새 소식', () => {
  it('내가 볼 수 있는 모든 프로젝트에서 다른 사람이 바꾼 것을 한데 모아 센다', async () => {
    for (const c of [hana.client, seo.client, outsider.client, admin]) await seen(c);
    await bundle(admin, a, '가');
    await bundle(admin, b, '나');
    await bundle(admin, open, '다');
    expect((await unread(hana.client)).count).toBe(3);
    expect((await unread(seo.client)).count).toBe(2);
    expect((await unread(outsider.client)).count).toBe(1);
    expect((await unread(admin)).count).toBe(0);
  });
  it('목록에는 어느 프로젝트의 소식인지 들어 있고, 볼 수 없는 프로젝트의 것은 없다', async () => {
    const mine = (await news(hana.client)).items.slice(0, 3);
    expect(mine.map((x) => [x.project?.name, x.action])).toEqual([['공개', 'bundle.created'], ['B', 'bundle.created'], ['A', 'bundle.created']]);
    expect((await news(seo.client)).items.map((x) => x.project?.name)).not.toContain('B');
    expect(new Set((await news(outsider.client)).items.map((x) => x.project?.name))).toEqual(new Set(['공개']));
    await hana.client.get('/news?cursor=broken').expect(400);
  });
  it('확인하면 모든 프로젝트의 소식이 한 번에 0이 되고, 그 뒤의 변경부터 다시 센다', async () => {
    await seen(hana.client);
    expect((await unread(hana.client)).count).toBe(0);
    expect((await unread(seo.client)).count).toBe(2);
    await bundle(seo.client, a, '라');
    expect((await unread(hana.client)).count).toBe(1);
    expect((await unread(seo.client)).count).toBe(2);
  });
  it('업무를 지우고, 되돌리고, 완전히 지운 것도 소식이다. 업무를 고친 것은 아니다', async () => {
    await seen(hana.client);
    const made = (await admin.post('/tasks', { title: '업무', projectId: a.id }).expect(201)).body;
    await admin.patch(`/tasks/${made.id}`, { title: '고친 업무' }).expect(200);
    expect((await unread(hana.client)).count).toBe(0);
    await admin.delete(`/tasks/${made.id}`).expect(204);
    await admin.post(`/tasks/${made.id}/restore`).expect(200);
    await admin.delete(`/tasks/${made.id}`).expect(204);
    await admin.delete(`/tasks/${made.id}/permanent`).expect(204);
    expect((await unread(hana.client)).count).toBe(4);
  });
  it('프로젝트에서 빠지면 그 프로젝트의 소식은 보이지 않는다', async () => {
    await seen(seo.client);
    await bundle(admin, a, '마');
    expect((await unread(seo.client)).count).toBe(1);
    await admin.delete(`/projects/${a.id}/members/${seo.id}`).expect(204);
    expect((await unread(seo.client)).count).toBe(0);
    expect((await news(seo.client)).items.every((x) => x.project?.name === '공개')).toBe(true);
  });
  it('확인한 자리는 줄어들지 않고, 겹쳐 불러도 같다', async () => {
    await seen(hana.client);
    const before = (await unread(hana.client)).seenId;
    await Promise.all(Array.from({ length: 5 }, () => seen(hana.client)));
    expect((await unread(hana.client)).seenId).toBe(before);
    expect(before).toBeGreaterThan(0);
  });
  it('아무리 많아도 100까지만 세고, 목록은 50건씩 이어진다', async () => {
    await seen(hana.client);
    for (let i = 0; i < 105; i++) await bundle(admin, b, `많은 묶음 ${i}`);
    expect((await unread(hana.client)).count).toBe(100);
    const first = await news(hana.client);
    expect(first.items).toHaveLength(50);
    const second = await news(hana.client, `?cursor=${first.nextCursor}`);
    expect(second.items).toHaveLength(50);
    expect(Number(second.items[0]!.id)).toBeLessThan(Number(first.items.at(-1)!.id));
  });
});
