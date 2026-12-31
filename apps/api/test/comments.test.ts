import type { Comment, ProjectDetail, Task } from '@ilgam/contract';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comments } from '../src/db/schema.js';
import { adminClient, Client, join, startApp, type TestApp, key } from './helpers.js';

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

const task = async (title: string, projectId = a.id, c: Client = admin) => (await c.post('/tasks', { title, projectId }).expect(201)).body as Task;
// 순서를 확인하는 테스트가 많다. 쓴 때가 밀리초까지 같으면 순서가 정해지지 않으므로 조금 띄운다.
const write = async (taskId: string, body: string, c: Client = hana.client) => {
  await new Promise((resolve) => setTimeout(resolve, 2));
  return (await c.post(`/tasks/${taskId}/comments`, { body }).expect(201)).body as Comment;
};
const list = async (taskId: string, c: Client = hana.client, query = '') =>
  (await c.get(`/tasks/${taskId}/comments${query}`).expect(200)).body as { items: Comment[]; nextCursor: string | null };

describe('쓰고 읽기', () => {
  it('멤버가 쓰면 최근에 쓴 것부터 보이고, 업무에 댓글 수가 붙는다', async () => {
    const { id } = await task('댓글 업무');
    const first = await write(id, '  첫 댓글  ');
    expect(first).toMatchObject({ body: '첫 댓글', author: { id: hana.id }, editedAt: null, canEdit: true, canDelete: true });
    await write(id, '둘째\n줄바꿈', duri.client);
    expect((await list(id)).items.map((c) => c.body)).toEqual(['둘째\n줄바꿈', '첫 댓글']);
    expect((await hana.client.get(`/tasks/${id}`).expect(200)).body.commentCount).toBe(2);
    const listed = (await hana.client.get(`/tasks?projectId=${a.id}`).expect(200)).body.items.find((x: Task) => x.id === id);
    expect(listed.commentCount).toBe(2);
    expect((await task('댓글 없는 업무')).commentCount).toBe(0);
  });
  it('검색 결과와 휴지통 목록에도 댓글 수가 붙는다', async () => {
    const { id } = await task('세어 볼 업무');
    await write(id, '하나');
    const found = (await hana.client.get(`/tasks/search?q=${encodeURIComponent('세어 볼')}`).expect(200)).body.items as Task[];
    expect(found.map((x) => x.commentCount)).toEqual([1]);
    await hana.client.delete(`/tasks/${id}`).expect(204);
    const trashed = (await manager.client.get(`/tasks?projectId=${a.id}&deleted=true`).expect(200)).body.items as Task[];
    expect(trashed.find((x) => x.id === id)!.commentCount).toBe(1);
  });
  it('프로젝트에 속하지 않은 관리자도 쓰고, 자기 댓글을 고치고 지운다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { key: key(), name: '관리자만' })).body;
    await admin.delete(`/projects/${p.id}/members/${(await admin.get('/me')).body.id}`).expect(204);
    const { id } = await task('관리자 댓글', p.id);
    const comment = await write(id, '관리자가 씀', admin);
    expect(comment).toMatchObject({ canEdit: true, canDelete: true });
    expect((await admin.patch(`/comments/${comment.id}`, { body: '관리자가 고침' }).expect(200)).body.body).toBe('관리자가 고침');
    await admin.delete(`/comments/${comment.id}`).expect(204);
  });
  it('남의 댓글은 고치거나 지울 수 없다고 알려 준다', async () => {
    const { id } = await task('권한 표시');
    await write(id, '하나가 씀');
    expect((await list(id, duri.client)).items[0]).toMatchObject({ canEdit: false, canDelete: false });
    expect((await list(id, manager.client)).items[0]).toMatchObject({ canEdit: false, canDelete: true });
    expect((await list(id, admin)).items[0]).toMatchObject({ canEdit: false, canDelete: true });
  });
  it('비거나 너무 길거나 DB가 받지 못하는 글자가 있으면 400', async () => {
    const { id } = await task('검증');
    for (const body of ['', '   ', '가'.repeat(5001), '가\0나']) {
      expect((await hana.client.post(`/tasks/${id}/comments`, { body }).expect(400)).body.fields).toHaveProperty('body');
    }
    await hana.client.post(`/tasks/${id}/comments`, {}).expect(400);
    await write(id, '가'.repeat(5000));
  });
  it('50건씩 빠짐없이 나눠 읽고, 목록 위치가 틀리면 400', async () => {
    const { id } = await task('많은 댓글');
    for (let i = 0; i < 120; i += 1) await write(id, `댓글 ${i}`);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: Comment[]; nextCursor: string | null } = await list(id, hana.client, cursor ? `?cursor=${cursor}` : '');
      expect(page.items.length).toBeLessThanOrEqual(50);
      seen.push(...page.items.map((c) => c.body));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `댓글 ${119 - i}`));
    await hana.client.get(`/tasks/${id}/comments?cursor=broken`).expect(400);
    const yearZero = Buffer.from(JSON.stringify(['0000-01-01T00:00:00.000Z', id])).toString('base64url');
    await hana.client.get(`/tasks/${id}/comments?cursor=${yearZero}`).expect(400);
  });
});

describe('볼 수 있는 범위', () => {
  it('속하지 않은 비공개 프로젝트의 댓글은 있는지도 알 수 없다', async () => {
    const { id } = await task('비공개');
    const comment = await write(id, '안 보임');
    await outsider.client.get(`/tasks/${id}/comments`).expect(404);
    await outsider.client.post(`/tasks/${id}/comments`, { body: 'x' }).expect(404);
    await outsider.client.patch(`/comments/${comment.id}`, { body: 'x' }).expect(404);
    await outsider.client.delete(`/comments/${comment.id}`).expect(404);
  });
  it('전체 공개 프로젝트는 속하지 않아도 읽지만 쓰지는 못한다', async () => {
    const { id } = await task('공개 업무', open.id);
    const comment = await write(id, '관리자가 씀', admin);
    expect((await list(id, outsider.client)).items[0]).toMatchObject({ body: '관리자가 씀', canEdit: false, canDelete: false });
    await outsider.client.post(`/tasks/${id}/comments`, { body: 'x' }).expect(403);
    await outsider.client.delete(`/comments/${comment.id}`).expect(403);
  });
  it('로그인하지 않았거나 없는 업무·댓글이면 401, 404', async () => {
    const { id } = await task('없는 것');
    await new Client(t.app).get(`/tasks/${id}/comments`).expect(401);
    await hana.client.get(`/tasks/${a.id}/comments`).expect(404);
    await hana.client.patch(`/comments/${id}`, { body: 'x' }).expect(404);
    await hana.client.delete('/comments/not-a-uuid').expect(404);
  });
});

describe('고치고 지우기', () => {
  it('쓴 사람만 고치고, 고친 때가 남는다. 같은 내용이면 고친 것으로 보지 않는다', async () => {
    const { id } = await task('고치기');
    const comment = await write(id, '처음');
    expect((await hana.client.patch(`/comments/${comment.id}`, { body: ' 처음 ' }).expect(200)).body.editedAt).toBeNull();
    const edited = (await hana.client.patch(`/comments/${comment.id}`, { body: '고침' }).expect(200)).body as Comment;
    expect(edited).toMatchObject({ body: '고침', author: { id: hana.id } });
    expect(edited.editedAt).not.toBeNull();
    await duri.client.patch(`/comments/${comment.id}`, { body: '남이 고침' }).expect(403);
    await manager.client.patch(`/comments/${comment.id}`, { body: '관리자가 고침' }).expect(403);
    await hana.client.patch(`/comments/${comment.id}`, { body: ' ' }).expect(400);
    expect((await list(id)).items[0]!.body).toBe('고침');
  });
  it('쓴 사람과 프로젝트 관리자만 지운다', async () => {
    const { id } = await task('지우기');
    const mine = await write(id, '내 댓글');
    const other = await write(id, '둘이 씀', duri.client);
    await duri.client.delete(`/comments/${mine.id}`).expect(403);
    await hana.client.delete(`/comments/${mine.id}`).expect(204);
    await hana.client.delete(`/comments/${mine.id}`).expect(404);
    await manager.client.delete(`/comments/${other.id}`).expect(204);
    expect((await list(id)).items).toEqual([]);
    expect((await hana.client.get(`/tasks/${id}`).expect(200)).body.commentCount).toBe(0);
  });
  it('프로젝트에서 빠진 사람의 댓글은 남지만, 그 사람은 고치거나 지우지 못한다', async () => {
    const p: ProjectDetail = (await admin.post('/projects', { key: key(), name: '빠질 곳', isPublic: true })).body;
    const gone = await join(t.app, admin, 'gone', [p.id]);
    const { id } = await task('빠진 멤버', p.id);
    const comment = await write(id, '빠지기 전', gone.client);
    await admin.delete(`/projects/${p.id}/members/${gone.id}`).expect(204);
    expect((await list(id, gone.client)).items[0]).toMatchObject({ body: '빠지기 전', canEdit: false, canDelete: false });
    await gone.client.patch(`/comments/${comment.id}`, { body: 'x' }).expect(403);
    await gone.client.delete(`/comments/${comment.id}`).expect(403);
  });
});

describe('업무 삭제와 함께', () => {
  it('휴지통에 있는 동안은 볼 수도 쓸 수도 없고, 되돌리면 그대로 있다', async () => {
    const { id } = await task('휴지통');
    const comment = await write(id, '남는 댓글');
    await hana.client.delete(`/tasks/${id}`).expect(204);
    await hana.client.get(`/tasks/${id}/comments`).expect(404);
    await hana.client.post(`/tasks/${id}/comments`, { body: 'x' }).expect(404);
    await hana.client.patch(`/comments/${comment.id}`, { body: 'x' }).expect(404);
    await hana.client.delete(`/comments/${comment.id}`).expect(404);
    await manager.client.post(`/tasks/${id}/restore`).expect(200);
    expect((await list(id)).items.map((c) => c.body)).toEqual(['남는 댓글']);
  });
  it('업무를 완전히 지우면 댓글도 지워진다', async () => {
    const { id } = await task('완전 삭제');
    await write(id, '사라질 댓글');
    await hana.client.delete(`/tasks/${id}`).expect(204);
    await manager.client.delete(`/tasks/${id}/permanent`).expect(204);
    expect(await t.db.select().from(comments).where(eq(comments.taskId, id))).toEqual([]);
  });
  it('댓글을 쓰는 것과 업무를 지우는 것이 겹쳐도 오류 없이 한쪽으로 끝난다', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { id } = await task(`겹침 ${round}`);
      const results = await Promise.all([
        ...Array.from({ length: 4 }, (_, i) => hana.client.post(`/tasks/${id}/comments`, { body: `겹친 댓글 ${i}` })),
        hana.client.delete(`/tasks/${id}`),
      ]);
      const statuses = results.map((res) => res.status);
      expect(statuses.at(-1)).toBe(204);
      for (const status of statuses.slice(0, -1)) expect([201, 404]).toContain(status);
      await manager.client.delete(`/tasks/${id}/permanent`).expect(204);
      expect(await t.db.select().from(comments).where(eq(comments.taskId, id))).toEqual([]);
    }
  });
});
