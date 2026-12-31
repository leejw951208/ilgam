import type { BundleList, ProjectDetail, Task } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let outsider: { client: Client; id: string };
let a: ProjectDetail;
let b: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  b = (await admin.post('/projects', { key: key(), name: 'B' })).body;
  hana = await join(t.app, admin, 'hana', [a.id, b.id]);
  outsider = await join(t.app, admin, 'outsider');
});
afterAll(() => t.app.close());

const bundle = async (name: string, project = a) => (await hana.client.post(`/projects/${project.id}/bundles`, { name }).expect(201)).body as { id: string; name: string };
const task = async (body: object) => (await hana.client.post('/tasks', { projectId: a.id, ...body }).expect(201)).body as Task;
const list = async () => (await hana.client.get(`/projects/${a.id}/bundles`).expect(200)).body as BundleList;
const titles = async (query: string) => (await hana.client.get(`/tasks?projectId=${a.id}${query}`).expect(200)).body.items.map((x: Task) => x.title).sort();

describe('묶음', () => {
  it('멤버가 만들고, 같은 이름은 만들 수 없다', async () => {
    const made = (await hana.client.post(`/projects/${a.id}/bundles`, { name: ' 메인 화면 ', description: '첫 화면' }).expect(201)).body;
    expect(made).toMatchObject({ name: '메인 화면', description: '첫 화면', counts: { todo: 0, in_progress: 0, custom: 0, done: 0 } });
    expect((await hana.client.post(`/projects/${a.id}/bundles`, { name: '메인 화면' }).expect(400)).body.fields).toHaveProperty('name');
    await hana.client.post(`/projects/${a.id}/bundles`, { name: ' ' }).expect(400);
  });
  it('볼 수 없으면 404, 보기만 하면 403', async () => {
    await outsider.client.get(`/projects/${a.id}/bundles`).expect(404);
    await outsider.client.post(`/projects/${a.id}/bundles`, { name: 'x' }).expect(404);
    await admin.patch(`/projects/${a.id}`, { isPublic: true }).expect(200);
    await outsider.client.get(`/projects/${a.id}/bundles`).expect(200);
    await outsider.client.post(`/projects/${a.id}/bundles`, { name: 'x' }).expect(403);
    await admin.patch(`/projects/${a.id}`, { isPublic: false }).expect(200);
  });
  it('업무를 묶음에 넣고 옮기면 이력에 남고, 다른 프로젝트의 묶음은 넣을 수 없다', async () => {
    const inquiry = await bundle('문의하기');
    const other = await bundle('남의 묶음', b);
    const made = await task({ title: '양식 만들기', bundleId: inquiry.id });
    expect(made.bundle).toEqual({ id: inquiry.id, name: '문의하기' });
    expect((await hana.client.post('/tasks', { projectId: a.id, title: 'x', bundleId: other.id }).expect(400)).body.fields).toHaveProperty('bundleId');
    expect((await hana.client.patch(`/tasks/${made.id}`, { bundleId: other.id }).expect(400)).body.fields).toHaveProperty('bundleId');
    const out = (await hana.client.patch(`/tasks/${made.id}`, { bundleId: null }).expect(200)).body as Task;
    expect(out.bundle).toBeNull();
    const [last] = (await hana.client.get(`/tasks/${made.id}/activities`).expect(200)).body.items;
    expect(last.changes).toEqual([{ field: 'bundle', from: '문의하기', to: null }]);
  });
  it('묶음마다 상태별 업무 수를 세고, 휴지통의 업무는 세지 않는다', async () => {
    const open = await bundle('공개 준비');
    const done = a.statuses.find((s) => s.kind === 'done')!.id;
    const one = await task({ title: '하나', bundleId: open.id });
    await task({ title: '둘', bundleId: open.id });
    const gone = await task({ title: '지울 것', bundleId: open.id });
    await hana.client.patch(`/tasks/${one.id}`, { statusId: done }).expect(200);
    await hana.client.delete(`/tasks/${gone.id}`).expect(204);
    const page = await list();
    expect(page.items.map((x) => x.name)).toEqual(['메인 화면', '문의하기', '공개 준비']);
    expect(page.items.find((x) => x.id === open.id)!.counts).toEqual({ todo: 1, in_progress: 0, custom: 0, done: 1 });
    expect(page.all).toEqual({ todo: 2, in_progress: 0, custom: 0, done: 1 });
    expect(page.none).toEqual({ todo: 1, in_progress: 0, custom: 0, done: 0 });
    expect(await titles(`&bundleId=${open.id}`)).toEqual(['둘']);
    expect(await titles(`&bundleId=${open.id}&done=true`)).toEqual(['하나']);
    expect(await titles('&bundleId=none')).toEqual(['양식 만들기']);
    await hana.client.get(`/tasks?projectId=${a.id}&bundleId=broken`).expect(400);
  });
  it('이름과 설명을 고치면 프로젝트 이력에 남는다', async () => {
    const made = await bundle('고칠 묶음');
    const next = (await hana.client.patch(`/projects/${a.id}/bundles/${made.id}`, { name: '고친 묶음', description: '설명' }).expect(200)).body;
    expect(next).toMatchObject({ name: '고친 묶음', description: '설명' });
    expect((await hana.client.patch(`/projects/${a.id}/bundles/${made.id}`, { name: '메인 화면' }).expect(400)).body.fields).toHaveProperty('name');
    await hana.client.patch(`/projects/${b.id}/bundles/${made.id}`, { name: 'x' }).expect(404);
    const [last] = (await hana.client.get(`/projects/${a.id}/activities`).expect(200)).body.items;
    expect(last).toMatchObject({ action: 'bundle.updated', changes: [{ field: 'name', from: '고칠 묶음', to: '고친 묶음' }, { field: 'description', from: '', to: '설명' }] });
  });
  it('멤버가 삭제하면 업무는 남고 묶음 없음이 된다', async () => {
    const made = await bundle('없앨 묶음');
    const kept = await task({ title: '남는 업무', bundleId: made.id });
    await outsider.client.delete(`/projects/${a.id}/bundles/${made.id}`).expect(404);
    await hana.client.delete(`/projects/${a.id}/bundles/${made.id}`).expect(204);
    expect((await hana.client.get(`/tasks/${kept.id}`).expect(200)).body.bundle).toBeNull();
    expect((await list()).items.map((x) => x.name)).not.toContain('없앨 묶음');
    const [taskLog] = (await hana.client.get(`/tasks/${kept.id}/activities`).expect(200)).body.items;
    expect(taskLog.changes).toEqual([{ field: 'bundle', from: '없앨 묶음', to: null }]);
    const [projectLog] = (await hana.client.get(`/projects/${a.id}/activities`).expect(200)).body.items;
    expect(projectLog).toMatchObject({ action: 'bundle.deleted', changes: [{ field: 'name', from: '없앨 묶음', to: null }] });
    await hana.client.delete(`/projects/${a.id}/bundles/${made.id}`).expect(404);
  });
});
