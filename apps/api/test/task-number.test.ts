import type { ProjectDetail, Task } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, type Client, join, startApp, type TestApp } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let outsider: { client: Client; id: string };
let web: ProjectDetail;
let app: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  web = (await admin.post('/projects', { name: '홈페이지', key: 'web' }).expect(201)).body;
  app = (await admin.post('/projects', { name: '앱', key: 'APP2' }).expect(201)).body;
  hana = await join(t.app, admin, 'hana', [web.id, app.id]);
  outsider = await join(t.app, admin, 'outsider');
  await admin.put(`/projects/${web.id}/members/${hana.id}`, { role: 'manager' }).expect(200);
});
afterAll(() => t.app.close());

const create = async (title: string, project = web) => (await hana.client.post('/tasks', { title, projectId: project.id }).expect(201)).body as Task;
const found = async (q: string, c: Client = hana.client) =>
  ((await c.get(`/tasks/search?${new URLSearchParams({ q })}`).expect(200)).body.items as Task[]).map((task) => task.title);

describe('프로젝트 키', () => {
  it('소문자로 넣어도 대문자로 저장하고, 목록과 상세에 보인다', async () => {
    expect(web.key).toBe('WEB');
    const listed = (await admin.get('/projects').expect(200)).body.items as { id: string; key: string }[];
    expect(listed.find((p) => p.id === app.id)?.key).toBe('APP2');
  });
  it('키가 없거나 모양이 틀리면 400', async () => {
    for (const key of [undefined, '', 'A', '1AB', 'A-B', '한글', 'ABCDEFGHIJK', 12]) {
      const res = await admin.post('/projects', { name: '틀린 키', key }).expect(400);
      expect(res.body.fields).toHaveProperty('key');
    }
  });
  it('겹치는 키는 400이고, 보관한 프로젝트의 키도 쓸 수 없다', async () => {
    const res = await admin.post('/projects', { name: '겹침', key: 'Web' }).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', fields: { key: '이미 쓰는 키입니다.' } });
    const old: ProjectDetail = (await admin.post('/projects', { name: '보관할 곳', key: 'OLD' }).expect(201)).body;
    await admin.delete(`/projects/${old.id}`).expect(204);
    await admin.post('/projects', { name: '보관한 키', key: 'OLD' }).expect(400);
    expect((await admin.get('/projects/archived').expect(200)).body.items[0]).toMatchObject({ id: old.id, key: 'OLD' });
    // 완전히 지우면 다시 쓸 수 있다.
    await admin.delete(`/projects/${old.id}/permanent`).expect(204);
    await admin.post('/projects', { name: '지운 뒤', key: 'OLD' }).expect(201);
  });
  it('관리자만 바꾸고, 바꾸면 업무 번호가 새 키로 보이며 이력에 남는다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { name: '바꿀 곳', key: 'BEFORE' }).expect(201)).body;
    await admin.put(`/projects/${p.id}/members/${hana.id}`, { role: 'manager' }).expect(200);
    const task = await create('키가 바뀔 업무', p);
    expect(task.key).toBe('BEFORE-1');
    await hana.client.patch(`/projects/${p.id}`, { key: 'AFTER' }).expect(403);
    expect((await admin.patch(`/projects/${p.id}`, { key: 'web' }).expect(400)).body.fields).toEqual({ key: '이미 쓰는 키입니다.' });
    expect((await admin.patch(`/projects/${p.id}`, { key: 'after' }).expect(200)).body.key).toBe('AFTER');
    await admin.patch(`/projects/${p.id}`, { key: 'AFTER' }).expect(200);
    expect((await hana.client.get(`/tasks/${task.id}`).expect(200)).body).toMatchObject({ key: 'AFTER-1', project: { key: 'AFTER' } });
    await hana.client.get('/tasks/AFTER-1').expect(200);
    await hana.client.get('/tasks/BEFORE-1').expect(404);
    const items = (await admin.get(`/projects/${p.id}/activities`).expect(200)).body.items as { action: string; changes: object[] }[];
    expect(items.filter((a) => a.action === 'project.updated').map((a) => a.changes)).toEqual([[{ field: 'key', from: 'BEFORE', to: 'AFTER' }]]);
  });
});

describe('업무 번호', () => {
  it('프로젝트마다 1부터 등록한 순서대로 받는다', async () => {
    expect((await create('첫째')).key).toBe('WEB-1');
    expect((await create('둘째')).key).toBe('WEB-2');
    expect((await create('앱 첫째', app)).key).toBe('APP2-1');
    expect((await create('셋째')).key).toBe('WEB-3');
    const listed = (await hana.client.get(`/tasks?projectId=${web.id}`).expect(200)).body.items as Task[];
    expect(listed.map((task) => task.key).sort()).toEqual(['WEB-1', 'WEB-2', 'WEB-3']);
  });
  it('휴지통으로 보내거나 완전히 지운 업무의 번호를 다시 쓰지 않는다', async () => {
    const last = await create('지울 업무');
    expect(last.key).toBe('WEB-4');
    await hana.client.delete(`/tasks/${last.id}`).expect(204);
    expect((await create('휴지통 뒤')).key).toBe('WEB-5');
    await hana.client.delete(`/tasks/${last.id}/permanent`).expect(204);
    expect((await create('완전 삭제 뒤')).key).toBe('WEB-6');
  });
  it('등록이 실패하면 번호를 건너뛰지 않는다', async () => {
    await hana.client.post('/tasks', { title: '틀린 유형', projectId: web.id, typeId: app.types[0]!.id }).expect(400);
    expect((await create('실패 뒤')).key).toBe('WEB-7');
  });
  it('동시에 등록해도 번호가 겹치거나 비지 않는다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { name: '동시', key: 'RACE' }).expect(201)).body;
    const made = await Promise.all(Array.from({ length: 20 }, (_, i) => admin.post('/tasks', { title: `동시 ${i}`, projectId: p.id })));
    expect(made.map((res) => res.status)).toEqual(Array(20).fill(201));
    expect(made.map((res) => Number((res.body as Task).key.split('-')[1])).sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  it('등록과 프로젝트 보관이 겹쳐도 500이 나지 않는다', async () => {
    for (let i = 0; i < 6; i++) {
      const p: ProjectDetail = (await admin.post('/projects', { name: `겹침 ${i}`, key: `LOCK${i}` }).expect(201)).body;
      const [archive, ...creates] = await Promise.all([
        admin.delete(`/projects/${p.id}`),
        ...Array.from({ length: 4 }, () => admin.post('/tasks', { title: '겹침', projectId: p.id })),
      ]);
      expect(archive!.status).toBe(204);
      for (const res of creates) expect([201, 404]).toContain(res.status);
    }
  });
});

describe('번호로 찾기', () => {
  it('id 대신 번호로 상세를 읽는다. 키의 대소문자는 가리지 않는다', async () => {
    const first = (await hana.client.get('/tasks/WEB-1').expect(200)).body as Task;
    expect(first.title).toBe('첫째');
    expect((await hana.client.get('/tasks/web-1').expect(200)).body.id).toBe(first.id);
  });
  it('없는 번호, 볼 수 없는 업무, 휴지통의 업무, 모양이 틀린 번호는 404다', async () => {
    await hana.client.get('/tasks/WEB-999').expect(404);
    await outsider.client.get('/tasks/WEB-1').expect(404);
    const gone = await create('휴지통으로');
    await hana.client.delete(`/tasks/${gone.id}`).expect(204);
    await hana.client.get(`/tasks/${gone.key}`).expect(404);
    for (const ref of ['WEB-0', 'WEB-01', 'WEB-', 'WEB-99999999999', 'W-1', 'WEB-1a']) await hana.client.get(`/tasks/${ref}`).expect(404);
  });
  it('번호는 상세에서만 받는다', async () => {
    await hana.client.patch('/tasks/WEB-1', { title: 'x' }).expect(404);
    await hana.client.delete('/tasks/WEB-1').expect(404);
  });
  it('검색에서 번호를 넣으면 그 업무와, 그 글자가 든 업무를 찾는다', async () => {
    await new Promise((resolve) => setTimeout(resolve, 2));
    await create('WEB-2 뒤에 할 일');
    expect(await found('web-2')).toEqual(['WEB-2 뒤에 할 일', '둘째']);
    expect(await found('APP2-1')).toEqual(['앱 첫째']);
    expect(await found('WEB-2 둘째')).toEqual(['둘째']);
  });
  it('볼 수 없는 프로젝트의 업무는 번호로도 찾지 못하고, 숫자가 너무 커도 오류가 나지 않는다', async () => {
    expect(await found('WEB-1', outsider.client)).toEqual([]);
    expect(await found('WEB-99999999999')).toEqual([]);
    expect(await found('WEB-999')).toEqual([]);
  });
});
