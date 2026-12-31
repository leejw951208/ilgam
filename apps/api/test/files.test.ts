import { FILE_MAX_BYTES, FILES_PER_TASK, type ProjectDetail, type Task, type TaskFile } from '@ilgam/contract';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ErrorFilter } from '../src/common/errors.js';
import { taskFiles } from '../src/db/schema.js';
import { adminClient, Client, join, ORIGIN, PASSWORD, startApp, type TestApp, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let duri: { client: Client; id: string };
let manager: { client: Client; id: string };
let outsider: { client: Client; id: string };
let a: ProjectDetail;
let open: ProjectDetail;

beforeAll(async () => {
  t = await startApp();
  admin = await adminClient(t.app);
  a = (await admin.post('/projects', { key: key(), name: 'A' })).body;
  open = (await admin.post('/projects', { key: key(), name: '공개', isPublic: true })).body;
  hana = await join(t.app, admin, 'hana', [a.id]);
  duri = await join(t.app, admin, 'duri', [a.id]);
  manager = await join(t.app, admin, 'manager', [a.id]);
  outsider = await join(t.app, admin, 'outsider');
  await admin.put(`/projects/${a.id}/members/${manager.id}`, { role: 'manager' }).expect(200);
});
afterAll(() => t.app.close());

const task = async (title: string, projectId = a.id) => (await admin.post('/tasks', { title, projectId }).expect(201)).body as Task;
const path = (taskId: string, name: string) => `/tasks/${taskId}/files?name=${encodeURIComponent(name)}`;
const upload = async (taskId: string, name: string, content: Buffer | string = '내용', c: Client = hana.client) =>
  (await c.upload(path(taskId, name), content).expect(201)).body as TaskFile;
const names = async (taskId: string, c: Client = hana.client) => ((await c.get(`/tasks/${taskId}/files`).expect(200)).body.items as TaskFile[]).map((file) => file.name);

describe('올리고 내려받기', () => {
  it('올린 내용 그대로 내려받고, 늘 내려받기로만 열린다', async () => {
    const { id } = await task('파일 업무');
    const content = randomBytes(300_000);
    const file = await upload(id, '회의록 (최종).pdf', content);
    expect(file).toMatchObject({ name: '회의록 (최종).pdf', size: 300_000, uploader: { id: hana.id }, canDelete: true });
    const res = await duri.client.download(`/files/${file.id}`).expect(200);
    expect(Buffer.compare(res.body, content)).toBe(0);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('회의록 ').replace(/%20/g, '%20')}%28%EC%B5%9C%EC%A2%85%29.pdf`);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
  it('JSON이나 HTML 파일도 내용 그대로 받고, 화면으로 열리지 않는다', async () => {
    const { id } = await task('위험한 파일');
    const html = '<script>alert(1)</script>';
    const file = await upload(id, 'page.html', html);
    const res = await hana.client.download(`/files/${file.id}`).expect(200);
    expect(res.body.toString()).toBe(html);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toContain('attachment');
    const json = await upload(id, 'data.json', '{"a":1}');
    expect((await hana.client.download(`/files/${json.id}`).expect(200)).body.toString()).toBe('{"a":1}');
  });
  it('올린 순으로 보이고, 업무에 파일 수가 붙고, 이력에 남는다', async () => {
    const { id } = await task('목록');
    await upload(id, '하나.txt');
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = await upload(id, '둘.txt', '둘', duri.client);
    expect(await names(id)).toEqual(['하나.txt', '둘.txt']);
    expect((await hana.client.get(`/tasks/${id}`).expect(200)).body.fileCount).toBe(2);
    expect((await hana.client.get(`/tasks?projectId=${a.id}`).expect(200)).body.items.find((x: Task) => x.id === id).fileCount).toBe(2);
    await duri.client.delete(`/files/${second.id}`).expect(204);
    const log = (await hana.client.get(`/tasks/${id}/activities`).expect(200)).body.items.slice(0, 3);
    expect(log.map((x: { action: string; changes: object[] }) => [x.action, x.changes[0]])).toEqual([
      ['file.removed', { field: 'file', from: '둘.txt', to: null }],
      ['file.added', { field: 'file', from: null, to: '둘.txt' }],
      ['file.added', { field: 'file', from: null, to: '하나.txt' }],
    ]);
  });
  it('자모로 풀린 한글 이름(macOS)은 합쳐서 둔다', async () => {
    const { id } = await task('한글 이름');
    const file = await upload(id, '보고서.txt'.normalize('NFD'));
    expect(file.name).toBe('보고서.txt'.normalize('NFC'));
    expect(file.name).not.toBe('보고서.txt'.normalize('NFD'));
  });
  it('이름이 없거나 경로가 들었거나, 비었거나, 파일 형식이 아니면 400', async () => {
    const { id } = await task('검증');
    await hana.client.upload(`/tasks/${id}/files`, 'x').expect(400);
    for (const name of ['  ', '../etc/passwd', 'a\\b.txt', '줄\n바꿈.txt', '가'.repeat(201)]) {
      expect((await hana.client.upload(path(id, name), 'x').expect(400)).body.fields).toHaveProperty('name');
    }
    expect((await hana.client.upload(path(id, 'empty.txt'), '').expect(400)).body.fields).toHaveProperty('file');
    expect((await hana.client.post(path(id, 'a.json'), { a: 1 }).expect(400)).body.fields).toHaveProperty('file');
    expect(await names(id)).toEqual([]);
  });
  it(`${FILE_MAX_BYTES / 1024 / 1024}MB까지 올리고, 넘으면 413`, async () => {
    const { id } = await task('큰 파일');
    const full = randomBytes(FILE_MAX_BYTES);
    const file = await upload(id, 'full.bin', full);
    expect(Buffer.compare((await hana.client.download(`/files/${file.id}`).expect(200)).body, full)).toBe(0);
    const res = await hana.client.upload(path(id, 'over.bin'), Buffer.concat([full, Buffer.from('x')])).expect(413);
    expect(res.body.fields).toHaveProperty('file');
    expect(await names(id)).toEqual(['full.bin']);
  });
  it('길이를 알리지 않고 보낸 큰 파일도 413으로 답하고, 그 뒤에 온 작은 파일은 받는다', async () => {
    const { id } = await task('나눠 보낸 파일');
    const server = t.app.getHttpServer();
    await new Promise<void>((resolve) => { server.listen(0, resolve); });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ loginId: 'hana', password: PASSWORD }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const send = (name: string, megabytes: number) => {
      let left = megabytes;
      const body = new ReadableStream<Uint8Array>({ pull(controller) { if (left-- > 0) controller.enqueue(new Uint8Array(1024 * 1024)); else controller.close(); } });
      return fetch(`${base}${path(id, name)}`, {
        method: 'POST', headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/octet-stream' }, body, duplex: 'half',
      } as RequestInit);
    };
    const over = await send('stream-over.bin', 25);
    expect(over.status).toBe(413);
    expect((await over.json()).fields).toHaveProperty('file');
    expect((await send('stream-ok.bin', 3)).status).toBe(201);
    expect(await names(id)).toEqual(['stream-ok.bin']);
  });
  it(`업무 하나에 ${FILES_PER_TASK}개까지 붙이고, 겹쳐 올려도 넘지 않는다`, async () => {
    const { id } = await task('많은 파일');
    for (let i = 0; i < FILES_PER_TASK - 2; i += 1) await upload(id, `${i}.txt`);
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => hana.client.upload(path(id, `겹침 ${i}.txt`), 'x')));
    expect(results.map((res) => res.status).sort()).toEqual([201, 201, 400, 400, 400]);
    expect(await names(id)).toHaveLength(FILES_PER_TASK);
    expect((await hana.client.upload(path(id, '하나 더.txt'), 'x').expect(400)).body.fields).toHaveProperty('file');
  });
});

describe('볼 수 있는 범위와 지우기', () => {
  it('속하지 않은 비공개 프로젝트의 파일은 있는지도 알 수 없다', async () => {
    const { id } = await task('비공개');
    const file = await upload(id, '비밀.txt');
    await outsider.client.get(`/tasks/${id}/files`).expect(404);
    await outsider.client.get(`/files/${file.id}`).expect(404);
    await outsider.client.upload(path(id, 'x.txt'), 'x').expect(404);
    await outsider.client.delete(`/files/${file.id}`).expect(404);
    await new Client(t.app).get(`/files/${file.id}`).expect(401);
  });
  it('전체 공개 프로젝트는 속하지 않아도 내려받지만 올리거나 지우지 못한다', async () => {
    const { id } = await task('공개 업무', open.id);
    const file = await upload(id, '공개.txt', '공개 내용', admin);
    expect((await outsider.client.get(`/tasks/${id}/files`).expect(200)).body.items[0]).toMatchObject({ name: '공개.txt', canDelete: false });
    expect((await outsider.client.download(`/files/${file.id}`).expect(200)).body.toString()).toBe('공개 내용');
    await outsider.client.upload(path(id, 'x.txt'), 'x').expect(403);
    await outsider.client.delete(`/files/${file.id}`).expect(403);
  });
  it('올린 사람과 프로젝트 관리자만 지운다', async () => {
    const { id } = await task('지우기');
    const mine = await upload(id, '내 것.txt');
    const other = await upload(id, '두리 것.txt', 'x', duri.client);
    expect((await duri.client.get(`/tasks/${id}/files`).expect(200)).body.items.map((f: TaskFile) => f.canDelete)).toEqual([false, true]);
    await duri.client.delete(`/files/${mine.id}`).expect(403);
    await hana.client.delete(`/files/${mine.id}`).expect(204);
    await hana.client.delete(`/files/${mine.id}`).expect(404);
    await manager.client.delete(`/files/${other.id}`).expect(204);
    expect((await hana.client.get(`/tasks/${id}`).expect(200)).body.fileCount).toBe(0);
  });
  it('휴지통에 있는 동안은 볼 수도 받을 수도 없고, 되돌리면 그대로 있다. 완전히 지우면 파일도 지워진다', async () => {
    const { id } = await task('휴지통');
    const file = await upload(id, '남는 파일.txt', '남는 내용');
    await hana.client.delete(`/tasks/${id}`).expect(204);
    await hana.client.get(`/tasks/${id}/files`).expect(404);
    await hana.client.get(`/files/${file.id}`).expect(404);
    await hana.client.upload(path(id, 'x.txt'), 'x').expect(404);
    await hana.client.delete(`/files/${file.id}`).expect(404);
    await manager.client.post(`/tasks/${id}/restore`).expect(200);
    expect((await hana.client.download(`/files/${file.id}`).expect(200)).body.toString()).toBe('남는 내용');
    await hana.client.delete(`/tasks/${id}`).expect(204);
    await manager.client.delete(`/tasks/${id}/permanent`).expect(204);
    expect(await t.db.select({ id: taskFiles.id }).from(taskFiles).where(eq(taskFiles.taskId, id))).toEqual([]);
  });
  it('없는 파일이나 잘못된 주소는 404', async () => {
    await hana.client.get(`/files/${a.id}`).expect(404);
    await hana.client.get('/files/not-a-uuid').expect(404);
    await hana.client.delete(`/files/${a.id}`).expect(404);
  });
});

describe('로그', () => {
  it('DB 오류를 남길 때 요청 값(파일 내용)은 빼고 질의와 원인만 남긴다', () => {
    const lines: string[] = [];
    const spy = vi.spyOn(Logger.prototype, 'error').mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
    const status: number[] = [];
    const res = { status: (code: number) => { status.push(code); return res; }, json: () => res };
    const failed = new DrizzleQueryError('insert into "task_files" ("content") values ($1)', ['id', Buffer.from('SECRET FILE CONTENT')], new Error('could not extend file: No space left on device'));
    new ErrorFilter().catch(failed, { switchToHttp: () => ({ getResponse: () => res }) } as never);
    spy.mockRestore();
    const logged = lines.join('\n');
    expect(status).toEqual([500]);
    expect(logged).toContain('insert into "task_files"');
    expect(logged).toContain('No space left on device');
    expect(logged).not.toContain('SECRET');
  });
});
