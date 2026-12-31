import type { ProjectDetail, UserProject } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let a: ProjectDetail;
let b: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  b = (await admin.post('/projects', { key: key(), name: 'B', isPublic: true })).body;
  hana = await join(t.app, admin, 'hana', [a.id]);
});
afterAll(() => t.app.close());

const projectsOf = async (userId: string) => (await admin.get(`/users/${userId}/projects`).expect(200)).body.items as UserProject[];
const roles = async (userId: string) => Object.fromEntries((await projectsOf(userId)).map((p) => [p.name, p.role]));

describe('멤버에게 지정한 프로젝트', () => {
  it('보관하지 않은 모든 프로젝트를 만든 순으로 주고, 속하지 않은 곳은 역할이 비어 있다', async () => {
    expect(await projectsOf(hana.id)).toEqual([
      expect.objectContaining({ name: '기본 프로젝트', role: null }),
      { id: a.id, name: 'A', isPublic: false, role: 'member' },
      { id: b.id, name: 'B', isPublic: true, role: null },
    ]);
  });
  it('프로젝트를 지정하고, 역할을 바꾸고, 빼면 그대로 보인다', async () => {
    await admin.put(`/projects/${b.id}/members/${hana.id}`, { role: 'manager' }).expect(200);
    await admin.put(`/projects/${a.id}/members/${hana.id}`, { role: 'manager' }).expect(200);
    expect(await roles(hana.id)).toMatchObject({ A: 'manager', B: 'manager' });
    await admin.put(`/projects/${a.id}/members/${hana.id}`, { role: 'member' }).expect(200);
    await admin.delete(`/projects/${b.id}/members/${hana.id}`).expect(204);
    expect(await roles(hana.id)).toMatchObject({ A: 'member', B: null });
    // 지정한 대로 그 사람에게 보인다.
    expect(((await hana.client.get('/projects').expect(200)).body.items as { name: string; canEdit: boolean }[]).map((p) => [p.name, p.canEdit])).toEqual([['A', true], ['B', false]]);
  });
  it('보관한 프로젝트는 나오지 않는다', async () => {
    const gone: ProjectDetail = (await admin.post('/projects', { key: key(), name: '보관할 곳' })).body;
    await admin.put(`/projects/${gone.id}/members/${hana.id}`, { role: 'member' }).expect(200);
    await admin.delete(`/projects/${gone.id}`).expect(204);
    expect((await projectsOf(hana.id)).map((p) => p.name)).not.toContain('보관할 곳');
  });
  it('관리자만 보고, 없는 사람이나 내보낸 사람은 404', async () => {
    await hana.client.get(`/users/${hana.id}/projects`).expect(403);
    await admin.put(`/projects/${a.id}/members/${hana.id}`, { role: 'manager' }).expect(200);
    await hana.client.get(`/users/${hana.id}/projects`).expect(403);
    await new Client(t.app).get(`/users/${hana.id}/projects`).expect(401);
    await admin.get(`/users/${a.id}/projects`).expect(404);
    await admin.get('/users/not-a-uuid/projects').expect(404);
    const gone = await join(t.app, admin, 'gone', [a.id]);
    await admin.delete(`/users/${gone.id}`).expect(204);
    await admin.get(`/users/${gone.id}/projects`).expect(404);
  });
});
