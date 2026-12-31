import type { ArchivedProject, ProjectDetail, ProjectSummary, Task } from '@ilgam/contract';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accountLinks, activityLogs, bundles, comments, projectMembers, projects, projectSlack, projectStatuses, projectTypes, taskFiles, tasks } from '../src/db/schema.js';
import { seoulClock, SlackService } from '../src/projects/slack.service.js';
import { PushService } from '../src/push/push.service.js';
import { adminClient, Client, join, PASSWORD, startApp, type TestApp, tokenOf, key } from './helpers.js';

let t: TestApp;
let admin: Client;
let hana: { client: Client; id: string };
let manager: { client: Client; id: string };
let slacked: string[] = [];
let pushed: string[] = [];

const HOOK = 'https://hooks.slack.com/services/T000/B000/secretsecret';
const device = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });

beforeAll(async () => {
  t = await startApp(
    async (_url, text) => { slacked.push(text); },
    async (target, payload) => { pushed.push(`${target.endpoint.split('/').at(-1)}: ${JSON.parse(payload).title}`); },
  );
  admin = await adminClient(t.app);
  hana = await join(t.app, admin, 'hana');
  manager = await join(t.app, admin, 'manager');
  await hana.client.put('/push/subscription', device('hana-phone')).expect(204);
});
afterAll(() => t.app.close());
beforeEach(async () => {
  await t.app.get(SlackService).settle();
  await t.app.get(PushService).settle();
  slacked = [];
  pushed = [];
});

/** 멤버 둘과 업무, 묶음, 댓글, 파일이 있는 프로젝트 */
async function filled(name: string, isPublic = false) {
  const project: ProjectDetail = (await admin.post('/projects', { key: key(), name, isPublic }).expect(201)).body;
  await admin.put(`/projects/${project.id}/members/${hana.id}`, { role: 'member' }).expect(200);
  await admin.put(`/projects/${project.id}/members/${manager.id}`, { role: 'manager' }).expect(200);
  const bundle = (await hana.client.post(`/projects/${project.id}/bundles`, { name: '묶음' }).expect(201)).body;
  const task: Task = (await hana.client.post('/tasks', { title: `${name}의 업무`, projectId: project.id, bundleId: bundle.id }).expect(201)).body;
  const comment = (await hana.client.post(`/tasks/${task.id}/comments`, { body: '댓글' }).expect(201)).body;
  const file = (await hana.client.upload(`/tasks/${task.id}/files?name=a.txt`, '내용').expect(201)).body;
  return { project, task, bundle, comment, file };
}
const projectNames = async (c: Client) => ((await c.get('/projects').expect(200)).body.items as ProjectSummary[]).map((p) => p.name);
const archivedList = async () => (await admin.get('/projects/archived').expect(200)).body.items as ArchivedProject[];

describe('보관', () => {
  it('관리자만 보관한다', async () => {
    const { project } = await filled('권한');
    await hana.client.delete(`/projects/${project.id}`).expect(403);
    await manager.client.delete(`/projects/${project.id}`).expect(403);
    const outsider = await join(t.app, admin, 'outsider');
    await outsider.client.delete(`/projects/${project.id}`).expect(404);
    await admin.delete(`/projects/${project.id}`).expect(204);
    await admin.delete(`/projects/${project.id}`).expect(404);
  });
  it('보관하면 관리자를 포함해 누구에게도 보이지 않고, 그 안의 모든 것이 404가 된다', async () => {
    const { project, task, bundle, comment, file } = await filled('숨길 곳', true);
    await admin.delete(`/projects/${project.id}`).expect(204);
    for (const c of [hana.client, manager.client, admin]) {
      expect(await projectNames(c)).not.toContain('숨길 곳');
      await c.get(`/projects/${project.id}`).expect(404);
      await c.get(`/projects/${project.id}/board`).expect(404);
      await c.get(`/projects/${project.id}/bundles`).expect(404);
      await c.get(`/projects/${project.id}/activities`).expect(404);
      await c.get(`/tasks/${task.id}`).expect(404);
      await c.get(`/tasks/${task.id}/comments`).expect(404);
      await c.get(`/tasks/${task.id}/files`).expect(404);
      await c.get(`/files/${file.id}`).expect(404);
      await c.get(`/tasks?projectId=${project.id}`).expect(404);
      await c.get(`/tasks/search?projectId=${project.id}`).expect(404);
      expect(((await c.get('/tasks/search?q=' + encodeURIComponent('숨길 곳')).expect(200)).body.items as Task[])).toEqual([]);
      expect(((await c.get('/tasks?assignee=me').expect(200)).body.items as Task[]).map((x) => x.title)).not.toContain('숨길 곳의 업무');
      expect(((await c.get('/news').expect(200)).body.items as { project?: { id: string } }[]).filter((x) => x.project?.id === project.id)).toEqual([]);
    }
    // 고치는 요청도 모두 없는 것으로 답한다.
    await hana.client.post('/tasks', { title: '새 업무', projectId: project.id }).expect(404);
    await hana.client.patch(`/tasks/${task.id}`, { title: '고침' }).expect(404);
    await hana.client.delete(`/tasks/${task.id}`).expect(404);
    await hana.client.post(`/tasks/${task.id}/comments`, { body: 'x' }).expect(404);
    await hana.client.patch(`/comments/${comment.id}`, { body: 'x' }).expect(404);
    await hana.client.upload(`/tasks/${task.id}/files?name=b.txt`, 'x').expect(404);
    await hana.client.delete(`/files/${file.id}`).expect(404);
    await hana.client.delete(`/projects/${project.id}/bundles/${bundle.id}`).expect(404);
    await admin.patch(`/projects/${project.id}`, { name: '고침' }).expect(404);
    await admin.put(`/projects/${project.id}/members/${hana.id}`, { role: 'manager' }).expect(404);
    await admin.post('/invites', { projectIds: [project.id] }).expect(400);
    await admin.delete(`/projects/${project.id}/members/${hana.id}`).expect(404);
    // 설정과 휴지통, 이력도 열리지 않는다.
    for (const c of [manager.client, admin]) {
      await c.get(`/projects/${project.id}/slack`).expect(404);
      await c.put(`/projects/${project.id}/slack`, { webhookUrl: HOOK }).expect(404);
      await c.post(`/projects/${project.id}/statuses`, { name: '검토' }).expect(404);
      await c.post(`/projects/${project.id}/types`, { name: '점검' }).expect(404);
      await c.post(`/projects/${project.id}/bundles`, { name: '새 묶음' }).expect(404);
      await c.get(`/tasks?projectId=${project.id}&deleted=true`).expect(404);
      await c.get(`/tasks/${task.id}/activities`).expect(404);
      await c.post(`/tasks/${task.id}/restore`).expect(404);
      await c.delete(`/comments/${comment.id}`).expect(404);
    }
  });
  it('보관한 프로젝트만 관리하던 사람은 전체 멤버 목록을 받지 못한다', async () => {
    const only = await join(t.app, admin, 'onlymanager');
    const project: ProjectDetail = (await admin.post('/projects', { key: key(), name: '관리하던 곳' }).expect(201)).body;
    await admin.put(`/projects/${project.id}/members/${only.id}`, { role: 'manager' }).expect(200);
    await only.client.get('/users').expect(200);
    await admin.delete(`/projects/${project.id}`).expect(204);
    await only.client.get('/users').expect(403);
  });
  it('보관한 프로젝트가 든 초대는 목록에 그 프로젝트가 보이지 않고, 받아들여도 그 프로젝트에는 들어가지 않는다', async () => {
    const gone = await filled('초대 뒤 보관한 곳');
    const stay = await filled('초대한 곳');
    const invite = (await admin.post('/invites', { projectIds: [gone.project.id, stay.project.id] }).expect(201)).body;
    await admin.delete(`/projects/${gone.project.id}`).expect(204);
    const listed = (await admin.get('/invites').expect(200)).body.items[0];
    expect(listed.projects.map((p: { name: string }) => p.name)).toEqual(['초대한 곳']);
    const invited = new Client(t.app);
    const me = (await invited.post(`/links/${tokenOf(invite.url)}`, { loginId: 'afterarchive', name: '보관 뒤 가입', password: PASSWORD }).expect(201)).body;
    const restored: ProjectDetail = (await admin.post(`/projects/${gone.project.id}/restore`).expect(200)).body;
    expect(restored.members.map((m) => m.id)).not.toContain(me.id);
    expect(await projectNames(invited)).toEqual(['초대한 곳']);
  });
  it('마지막에 쓴 프로젝트가 보관되면 다른 프로젝트에 등록한다', async () => {
    const keep = await filled('남는 곳');
    const gone = await filled('마지막에 쓴 곳');
    expect((await hana.client.get('/me')).body.lastProjectId).toBe(gone.project.id);
    await admin.delete(`/projects/${gone.project.id}`).expect(204);
    const created: Task = (await hana.client.post('/tasks', { title: '어디로 갈까' }).expect(201)).body;
    expect(created.project.id).not.toBe(gone.project.id);
    expect(keep.project.id).toBeTruthy();
  });
  it('보관한 프로젝트의 일은 Slack과 기기에 알리지 않는다', async () => {
    const { project } = await filled('조용한 곳');
    await admin.put(`/projects/${project.id}/slack`, { webhookUrl: HOOK }).expect(200);
    const DAY = 86_400_000;
    const at = new Date(Math.ceil(Date.now() / DAY) * DAY + DAY);
    const tomorrow = seoulClock(at).tomorrow;
    await admin.post('/tasks', { title: '내일 마감', projectId: project.id, assigneeId: hana.id, dueDate: tomorrow }).expect(201);
    await admin.delete(`/projects/${project.id}`).expect(204);
    await t.app.get(SlackService).settle();
    await t.app.get(PushService).settle();
    slacked = [];
    pushed = [];
    await t.app.get(SlackService).remindDue(at);
    await t.app.get(PushService).remindDue(at);
    await t.app.get(SlackService).settle();
    await t.app.get(PushService).settle();
    expect(slacked.filter((text) => text.includes('조용한 곳'))).toEqual([]);
    expect(pushed).toEqual([]);
    // 같은 날 되돌리면 Slack에는 그때 간다.
    await admin.post(`/projects/${project.id}/restore`).expect(200);
    await t.app.get(SlackService).remindDue(new Date(at.getTime() + 60_000));
    await t.app.get(SlackService).settle();
    expect(slacked.filter((text) => text.includes('조용한 곳'))).toHaveLength(1);
  });
  it('보관, 완전 삭제와 멤버 변경, 묶음 만들기, 프로젝트 고치기가 겹쳐도 오류 없이 한쪽으로 끝난다', async () => {
    for (let round = 0; round < 4; round += 1) {
      const { project } = await filled(`설정 겹침 ${round}`);
      const extra = await join(t.app, admin, `extra${round}`);
      const first = await Promise.all([
        admin.put(`/projects/${project.id}/members/${extra.id}`, { role: 'member' }),
        admin.delete(`/projects/${project.id}/members/${hana.id}`),
        manager.client.post(`/projects/${project.id}/bundles`, { name: `겹친 묶음 ${round}` }),
        manager.client.patch(`/projects/${project.id}`, { description: '겹쳐 고침' }),
        admin.delete(`/projects/${project.id}`),
      ]);
      expect(first.at(-1)!.status).toBe(204);
      for (const res of first.slice(0, -1)) expect([200, 201, 204, 404]).toContain(res.status);
      const second = await Promise.all([
        admin.put(`/projects/${project.id}/members/${extra.id}`, { role: 'manager' }),
        manager.client.post(`/projects/${project.id}/bundles`, { name: '지우는 중' }),
        admin.delete(`/projects/${project.id}/permanent`),
      ]);
      expect(second.map((res) => res.status)).toEqual([404, 404, 204]);
    }
  });
  it('보관과 업무 등록이 겹쳐도 오류 없이 한쪽으로 끝난다', async () => {
    for (let round = 0; round < 4; round += 1) {
      const { project } = await filled(`겹침 ${round}`);
      const results = await Promise.all([
        ...Array.from({ length: 4 }, (_, i) => hana.client.post('/tasks', { title: `겹친 업무 ${i}`, projectId: project.id })),
        admin.delete(`/projects/${project.id}`),
      ]);
      expect(results.at(-1)!.status).toBe(204);
      for (const res of results.slice(0, -1)) expect([201, 404]).toContain(res.status);
    }
  });
});

describe('되돌리기', () => {
  it('보관한 목록은 관리자만 보고, 되돌리면 멤버와 업무가 그대로 돌아온다', async () => {
    const { project, task, file } = await filled('돌아올 곳');
    await admin.delete(`/projects/${project.id}`).expect(204);
    await hana.client.get('/projects/archived').expect(403);
    const listed = (await archivedList()).find((p) => p.id === project.id)!;
    expect(listed).toMatchObject({ name: '돌아올 곳', taskCount: 1 });
    expect(listed.archivedBy).not.toBeNull();
    await hana.client.post(`/projects/${project.id}/restore`).expect(404);
    await manager.client.post(`/projects/${project.id}/restore`).expect(404);
    const restored: ProjectDetail = (await admin.post(`/projects/${project.id}/restore`).expect(200)).body;
    expect(restored.members.map((m) => m.id).sort()).toEqual(project.members.map((m) => m.id).concat(hana.id, manager.id).sort());
    await admin.post(`/projects/${project.id}/restore`).expect(404);
    expect(await projectNames(hana.client)).toContain('돌아올 곳');
    expect((await hana.client.get(`/tasks/${task.id}`).expect(200)).body).toMatchObject({ commentCount: 1, fileCount: 1, bundle: { name: '묶음' } });
    expect((await hana.client.download(`/files/${file.id}`).expect(200)).body.toString()).toBe('내용');
    expect((await archivedList()).map((p) => p.id)).not.toContain(project.id);
    const actions = (await admin.get(`/projects/${project.id}/activities`).expect(200)).body.items.map((x: { action: string }) => x.action);
    expect(actions.slice(0, 2)).toEqual(['project.restored', 'project.archived']);
  });
});

describe('완전 삭제', () => {
  it('보관한 것만, 관리자만 지운다', async () => {
    const { project } = await filled('아직 쓰는 곳');
    await admin.delete(`/projects/${project.id}/permanent`).expect(404);
    await admin.delete(`/projects/${project.id}`).expect(204);
    await manager.client.delete(`/projects/${project.id}/permanent`).expect(404);
    await admin.delete(`/projects/${project.id}/permanent`).expect(204);
    await admin.delete(`/projects/${project.id}/permanent`).expect(404);
    await admin.post(`/projects/${project.id}/restore`).expect(404);
  });
  it('업무, 댓글, 파일, 묶음, 설정, 멤버가 모두 지워지고 이력은 남는다', async () => {
    const { project, task } = await filled('사라질 곳');
    await admin.put(`/projects/${project.id}/slack`, { webhookUrl: HOOK }).expect(200);
    await admin.post(`/projects/${project.id}/statuses`, { name: '검토' }).expect(201);
    await hana.client.delete(`/tasks/${task.id}`).expect(204);
    await hana.client.post('/tasks', { title: '남은 업무', projectId: project.id }).expect(201);
    await admin.delete(`/projects/${project.id}`).expect(204);
    await admin.delete(`/projects/${project.id}/permanent`).expect(204);
    const left = await Promise.all([
      t.db.select({ id: projects.id }).from(projects).where(eq(projects.id, project.id)),
      t.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, project.id)),
      t.db.select({ id: comments.id }).from(comments).where(eq(comments.taskId, task.id)),
      t.db.select({ id: taskFiles.id }).from(taskFiles).where(eq(taskFiles.taskId, task.id)),
      t.db.select({ id: bundles.id }).from(bundles).where(eq(bundles.projectId, project.id)),
      t.db.select({ id: projectStatuses.id }).from(projectStatuses).where(eq(projectStatuses.projectId, project.id)),
      t.db.select({ id: projectTypes.id }).from(projectTypes).where(eq(projectTypes.projectId, project.id)),
      t.db.select({ id: projectMembers.userId }).from(projectMembers).where(eq(projectMembers.projectId, project.id)),
      t.db.select({ id: projectSlack.projectId }).from(projectSlack).where(eq(projectSlack.projectId, project.id)),
    ]);
    expect(left.map((rows) => rows.length)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const logs = await t.db.select().from(activityLogs).where(eq(activityLogs.projectId, project.id));
    expect(logs.map((x) => x.action)).toContain('project.created');
    expect(logs.map((x) => x.action)).toContain('project.archived');
    // 완전히 지운 것은 전체 설정 이력에 남는다.
    expect((await admin.get('/activities').expect(200)).body.items[0]).toMatchObject({
      action: 'project.purged', changes: [{ field: 'name', from: '사라질 곳', to: null }, { field: 'tasks', from: null, to: '2' }],
    });
    // 멤버였던 사람은 계속 쓸 수 있다.
    await hana.client.get('/tasks?assignee=me').expect(200);
    await hana.client.get('/news').expect(200);
  });
  it('지운 프로젝트가 들어 있던 초대 링크로도 가입된다', async () => {
    const { project } = await filled('초대했던 곳');
    const stay = await filled('남을 곳');
    const invite = (await admin.post('/invites', { projectIds: [project.id, stay.project.id] }).expect(201)).body;
    await admin.delete(`/projects/${project.id}`).expect(204);
    await admin.delete(`/projects/${project.id}/permanent`).expect(204);
    const [link] = await t.db.select({ projectIds: accountLinks.projectIds }).from(accountLinks).where(eq(accountLinks.projectIds, [stay.project.id]));
    expect(link).toBeDefined();
    const invited = new Client(t.app);
    await invited.post(`/links/${tokenOf(invite.url)}`, { loginId: 'invited', name: '초대받은 사람', password: PASSWORD }).expect(201);
    expect(await projectNames(invited)).toEqual(['남을 곳']);
  });
  it('마지막에 쓴 프로젝트가 완전히 지워진 사람도 업무를 등록할 수 있다', async () => {
    const keep = await filled('지운 뒤 남는 곳');
    const gone = await filled('지워질 마지막 곳');
    expect((await manager.client.post('/tasks', { title: '마지막으로 씀', projectId: gone.project.id }).expect(201)).body.project.id).toBe(gone.project.id);
    await admin.delete(`/projects/${gone.project.id}`).expect(204);
    await admin.delete(`/projects/${gone.project.id}/permanent`).expect(204);
    expect((await manager.client.get('/me').expect(200)).body.lastProjectId).toBe(gone.project.id);
    const created: Task = (await manager.client.post('/tasks', { title: '지운 뒤 등록' }).expect(201)).body;
    expect(created.project.id).not.toBe(gone.project.id);
    expect(keep.project.id).toBeTruthy();
  });
  it('완전 삭제와 초대 수락이 겹쳐도 오류 없이 끝난다', async () => {
    for (let round = 0; round < 4; round += 1) {
      const { project } = await filled(`겹친 삭제 ${round}`);
      const invite = (await admin.post('/invites', { projectIds: [project.id] }).expect(201)).body;
      await admin.delete(`/projects/${project.id}`).expect(204);
      const results = await Promise.all([
        new Client(t.app).post(`/links/${tokenOf(invite.url)}`, { loginId: `racer${round}`, name: '겹친 사람', password: PASSWORD }),
        admin.delete(`/projects/${project.id}/permanent`),
      ]);
      expect(results.map((res) => res.status)).toEqual([201, 204]);
    }
  });
});
