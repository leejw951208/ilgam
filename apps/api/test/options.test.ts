import type { ProjectDetail, Task } from '@ilgam/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, type Client, join, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let manager: { client: Client; id: string };
let member: { client: Client; id: string };
let p: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  p = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  manager = await join(t.app, admin, 'manager', [p.id]);
  member = await join(t.app, admin, 'member', [p.id]);
  await admin.put(`/projects/${p.id}/members/${manager.id}`, { role: 'manager' }).expect(200);
});
afterAll(() => t.app.close());

const url = (path: string) => `/projects/${p.id}/${path}`;
const detail = async () => (await manager.client.get(`/projects/${p.id}`).expect(200)).body as ProjectDetail;
const names = async (key: 'statuses' | 'types') => (await detail())[key].map((x) => x.name);
const add = async (key: 'statuses' | 'types', name: string) => (await manager.client.post(url(key), { name }).expect(201)).body as { id: string; name: string; kind: string };
const task = async (body: object) => (await member.client.post('/tasks', { projectId: p.id, ...body }).expect(201)).body as Task;
const lastLog = async (path: string) => (await manager.client.get(path).expect(200)).body.items[0];

describe('상태 설정', () => {
  it('프로젝트 관리자가 추가하면 완료 앞에 들어간다', async () => {
    expect(await add('statuses', ' 검토 ')).toMatchObject({ name: '검토', kind: 'custom' });
    expect(await names('statuses')).toEqual(['할 일', '진행 중', '검토', '완료']);
    await member.client.post(url('statuses'), { name: '보류' }).expect(403);
    expect((await manager.client.post(url('statuses'), { name: '검토' }).expect(400)).body.fields).toHaveProperty('name');
    await manager.client.post(url('statuses'), { name: ' ' }).expect(400);
    expect(await lastLog(url('activities'))).toMatchObject({ action: 'status.created', changes: [{ field: 'name', from: null, to: '검토' }] });
  });
  it('할 일과 완료 사이에서 진행 중과 추가한 상태의 순서를 바꾼다', async () => {
    const hold = await add('statuses', '보류');
    const { statuses } = await detail();
    const review = statuses.find((s) => s.name === '검토')!;
    const doing = statuses.find((s) => s.kind === 'in_progress')!;
    await manager.client.put(url('statuses/order'), { ids: [hold.id, doing.id, review.id] }).expect(204);
    expect(await names('statuses')).toEqual(['할 일', '보류', '진행 중', '검토', '완료']);
    // 일부만 보내거나 할 일·완료를 넣으면 받지 않는다.
    expect((await manager.client.put(url('statuses/order'), { ids: [hold.id, review.id] }).expect(400)).body.fields).toHaveProperty('ids');
    await manager.client.put(url('statuses/order'), { ids: [statuses[0]!.id, hold.id, doing.id, review.id] }).expect(400);
    await member.client.put(url('statuses/order'), { ids: [review.id, doing.id, hold.id] }).expect(403);
    expect((await add('statuses', '임시')).name).toBe('임시');
    expect(await names('statuses')).toEqual(['할 일', '보류', '진행 중', '검토', '임시', '완료']);
    await manager.client.delete(url(`statuses/${(await detail()).statuses.find((s) => s.name === '임시')!.id}`)).expect(204);
  });
  it('추가한 상태만 이름을 바꾼다', async () => {
    const { statuses } = await detail();
    const hold = statuses.find((s) => s.name === '보류')!;
    await manager.client.patch(url(`statuses/${hold.id}`), { name: '대기' }).expect(200);
    expect((await manager.client.patch(url(`statuses/${hold.id}`), { name: '검토' }).expect(400)).body.fields).toHaveProperty('name');
    await manager.client.patch(url(`statuses/${statuses[0]!.id}`), { name: '해야 할 일' }).expect(400);
    expect(await names('statuses')).toEqual(['할 일', '대기', '진행 중', '검토', '완료']);
    expect(await lastLog(url('activities'))).toMatchObject({ action: 'status.renamed', changes: [{ field: 'name', from: '보류', to: '대기' }] });
  });
  it('업무가 남은 상태는 옮길 상태를 골라야 제거하고, 완료로 옮기면 완료일이 생긴다', async () => {
    const { statuses } = await detail();
    const review = statuses.find((s) => s.name === '검토')!;
    const wait = statuses.find((s) => s.name === '대기')!;
    const done = statuses.find((s) => s.kind === 'done')!;
    const made = await task({ title: '검토할 업무' });
    const moved = (await member.client.patch(`/tasks/${made.id}`, { statusId: review.id }).expect(200)).body as Task;
    expect(moved.startedAt).not.toBeNull();
    await manager.client.delete(url(`statuses/${done.id}`)).expect(400);
    await member.client.delete(url(`statuses/${wait.id}`)).expect(403);
    await manager.client.delete(url(`statuses/${wait.id}`)).expect(204);
    expect((await manager.client.delete(url(`statuses/${review.id}`)).expect(400)).body.fields).toHaveProperty('moveTo');
    await manager.client.delete(url(`statuses/${review.id}?moveTo=${review.id}`)).expect(400);
    await manager.client.delete(url(`statuses/${review.id}?moveTo=${done.id}`)).expect(204);
    expect(await names('statuses')).toEqual(['할 일', '진행 중', '완료']);
    const after = (await member.client.get(`/tasks/${made.id}`).expect(200)).body as Task;
    expect(after.status.kind).toBe('done');
    expect(after.completedAt).not.toBeNull();
    expect((await lastLog(`/tasks/${made.id}/activities`)).changes).toEqual([{ field: 'status', from: '검토', to: '완료' }]);
    expect((await lastLog(url('activities'))).action).toBe('status.deleted');
    await manager.client.delete(url(`statuses/${review.id}`)).expect(404);
  });
});

describe('유형 설정', () => {
  it('추가하면 맨 뒤에 붙고, 추가한 유형만 이름을 바꾼다', async () => {
    const design = await add('types', '디자인');
    expect(await names('types')).toEqual(['기능', '버그', '문서', '기타', '디자인']);
    await member.client.post(url('types'), { name: '번역' }).expect(403);
    expect((await manager.client.post(url('types'), { name: '버그' }).expect(400)).body.fields).toHaveProperty('name');
    await manager.client.patch(url(`types/${design.id}`), { name: '화면 디자인' }).expect(200);
    await manager.client.patch(url(`types/${(await detail()).types[0]!.id}`), { name: '새 기능' }).expect(400);
    expect(await names('types')).toEqual(['기능', '버그', '문서', '기타', '화면 디자인']);
  });
  it('업무가 남은 유형은 옮길 유형을 골라야 제거한다', async () => {
    const { types } = await detail();
    const design = types.find((x) => x.name === '화면 디자인')!;
    const other = types.find((x) => x.kind === 'other')!;
    const made = await task({ title: '버튼 색 맞추기', typeId: design.id });
    await manager.client.delete(url(`types/${other.id}`)).expect(400);
    expect((await manager.client.delete(url(`types/${design.id}`)).expect(400)).body.fields).toHaveProperty('moveTo');
    await manager.client.delete(url(`types/${design.id}?moveTo=${other.id}`)).expect(204);
    expect(await names('types')).toEqual(['기능', '버그', '문서', '기타']);
    expect(((await member.client.get(`/tasks/${made.id}`).expect(200)).body as Task).type.name).toBe('기타');
    expect((await lastLog(`/tasks/${made.id}/activities`)).changes).toEqual([{ field: 'type', from: '화면 디자인', to: '기타' }]);
    const unused = await add('types', '회의');
    await manager.client.delete(url(`types/${unused.id}`)).expect(204);
  });
});
