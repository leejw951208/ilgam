#!/usr/bin/env node
// 일감의 업무를 Claude Code 같은 MCP 클라이언트에서 읽고 쓰게 하는 서버.
// 표준 입출력으로 말하므로, 화면에 찍을 말은 모두 stderr로 보낸다(stdout은 MCP 메시지 전용).
import { type ApiErrorBody, type Bundle, type BundleList, type Comment, type Me, type Page, type ProjectDetail, type ProjectSummary, type Task, TASK_KEY } from '@ilgam/contract';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod';

const base = (process.env.ILGAM_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const token = process.env.ILGAM_TOKEN;
if (!token) {
  console.error('ILGAM_TOKEN이 없습니다. 일감의 설정 > 개인 토큰에서 만든 값을 넣으세요.');
  process.exit(1);
}

class ApiError extends Error {}

/** 일감 API를 부른다. 실패하면 서버가 준 말을 그대로 담아 던진다. */
async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new ApiError(`일감 서버(${base})에 연결하지 못했습니다.`);
  });
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  const error = (await res.json().catch(() => ({}))) as Partial<ApiErrorBody>;
  // 어느 값이 틀렸는지 알 수 있게 칸 이름을 붙인다. 칸이 하나뿐이면 같은 말이 두 번 나오므로 이름만 붙인다.
  const wrong = Object.entries(error.fields ?? {});
  const fields = wrong.length === 1 && wrong[0]![1] === error.message ? ` (${wrong[0]![0]})` : wrong.length ? ` (${wrong.map(([key, text]) => `${key}: ${text}`).join(', ')})` : '';
  throw new ApiError(res.status === 401 ? '토큰이 맞지 않거나 끊겼습니다. 일감의 설정에서 새 토큰을 만들어 ILGAM_TOKEN에 넣으세요.' : `${error.message ?? `요청이 실패했습니다(${res.status}).`}${fields}`);
}

const query = (params: Record<string, string | undefined>) => {
  const filled = Object.entries(params).filter((entry): entry is [string, string] => !!entry[1]);
  return filled.length ? `?${new URLSearchParams(filled)}` : '';
};

/** 업무를 답에 싣는 모양. 설명은 길 수 있어 상세에서만 싣는다. */
const brief = (task: Task) => ({
  id: task.id,
  key: task.key,
  title: task.title,
  project: task.project.name,
  status: task.status.name,
  type: task.type.name,
  bundle: task.bundle?.name ?? null,
  assignee: task.assignee?.name ?? null,
  dueDate: task.dueDate,
  done: task.completedAt !== null,
  comments: task.commentCount,
  files: task.fileCount,
  url: `${base}/tasks/${task.id}`,
});
const page = (found: Page<Task>) => ({ tasks: found.items.map(brief), nextCursor: found.nextCursor });

type Reply = { content: { type: 'text'; text: string }[]; isError?: boolean };
/** 도구가 낸 값을 글로 돌려준다. 일감이 거절한 것은 오류로 표시해 이유를 그대로 알린다. */
async function reply(work: () => Promise<unknown>): Promise<Reply> {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(await work(), null, 2) }] };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { content: [{ type: 'text', text: error.message }], isError: true };
  }
}

const id = (what: string) => z.uuid().describe(what);
/** 업무는 id 대신 업무 번호(WEB-12)로도 가리킨다. */
const taskRef = z.union([z.uuid(), z.string().regex(TASK_KEY)]).describe('업무 id나 업무 번호(예: WEB-12)');
/** 업무 번호를 id로 바꾼다. 번호는 상세를 읽는 주소에서만 받으므로 먼저 읽어 id를 얻는다. */
const taskIdOf = async (ref: string) => (TASK_KEY.test(ref) ? (await api<Task>(`/tasks/${ref}`)).id : ref);
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const server = new McpServer({ name: 'ilgam', version: '0.4.0' });

server.registerTool('whoami', {
  title: '내 계정', description: '이 토큰의 주인이 누구인지 본다. 담당자를 "나"로 정하려면 여기서 받은 id를 쓴다. 관리자는 담당자가 될 수 없다.', inputSchema: z.object({}), annotations: READ,
}, () => reply(async () => {
  const me = await api<Me>('/me');
  return { id: me.id, loginId: me.loginId, name: me.name, isAdmin: me.isAdmin };
}));

server.registerTool('list_projects', {
  title: '프로젝트 목록', description: '내가 볼 수 있는 프로젝트를 본다. key는 그 프로젝트의 업무 번호 앞에 붙는 말이다(WEB-12의 WEB). canEdit이 false면 보기만 할 수 있는 전체 공개 프로젝트다.', inputSchema: z.object({}), annotations: READ,
}, () => reply(async () => (await api<Page<ProjectSummary>>('/projects')).items.map(({ id: projectId, name, key, description, canEdit }) => ({ id: projectId, name, key, description, canEdit }))));

server.registerTool('get_project', {
  title: '프로젝트 상세', description: '프로젝트의 상태, 유형, 멤버, 묶음과 그 id를 본다. 업무를 등록하거나 고칠 때 넣을 statusId, typeId, assigneeId, bundleId를 여기서 찾는다.',
  inputSchema: z.object({ projectId: id('프로젝트 id') }), annotations: READ,
}, ({ projectId }) => reply(async () => {
  const [project, bundles] = await Promise.all([api<ProjectDetail>(`/projects/${projectId}`), api<BundleList>(`/projects/${projectId}/bundles`)]);
  return {
    id: project.id, name: project.name, key: project.key, description: project.description, canEdit: project.canEdit,
    statuses: project.statuses, types: project.types,
    members: project.members.map((member) => ({ id: member.id, name: member.name, role: member.role })),
    bundles: bundles.items.map((bundle) => ({ id: bundle.id, name: bundle.name })),
  };
}));

server.registerTool('create_bundle', {
  title: '묶음 만들기', description: '프로젝트에 묶음(관련 업무를 모은 것, Jira의 에픽)을 만든다. 받은 id를 create_task나 update_task의 bundleId에 넣어 업무를 묶음에 넣는다. 같은 이름의 묶음은 만들 수 없으니 get_project로 먼저 있는지 본다. 묶음의 이름을 고치거나 삭제하는 것은 일감 화면에서만 한다.',
  inputSchema: z.object({
    projectId: id('묶음을 만들 프로젝트'),
    name: z.string().min(1).max(50).describe('묶음 이름'),
    description: z.string().max(2000).optional().describe('설명'),
  }),
  annotations: WRITE,
}, ({ projectId, ...body }) => reply(async () => {
  const bundle = await api<Bundle>(`/projects/${projectId}/bundles`, 'POST', body);
  return { id: bundle.id, name: bundle.name, description: bundle.description, url: `${base}/projects/${projectId}?bundle=${bundle.id}` };
}));

server.registerTool('list_my_tasks', {
  title: '내 업무', description: '내가 맡은 업무를 본다. 남은 업무는 마감일이 빠른 순, 완료한 업무는 최근에 끝낸 순이다. 한 번에 50건이고 nextCursor로 이어 읽는다.',
  inputSchema: z.object({ done: z.boolean().optional().describe('true면 완료한 업무. 비우면 남은 업무'), cursor: z.string().optional().describe('이전 답의 nextCursor') }),
  annotations: READ,
}, ({ done, cursor }) => reply(async () => page(await api<Page<Task>>(`/tasks${query({ assignee: 'me', done: done ? 'true' : 'false', cursor })}`))));

server.registerTool('search_tasks', {
  title: '업무 검색', description: '볼 수 있는 모든 프로젝트에서 업무를 찾는다. 최근에 등록한 순으로 50건씩 주고 nextCursor로 이어 읽는다. 조건을 모두 비우면 전체를 준다.',
  inputSchema: z.object({
    q: z.string().max(100).optional().describe('제목이나 설명에 든 말이나 업무 번호(WEB-12). 띄어 쓴 낱말은 모두 들어 있어야 한다'),
    projectId: id('이 프로젝트 안에서만 찾는다').optional(),
    assigneeId: z.union([z.uuid(), z.literal('none')]).optional().describe('담당자의 id. none이면 담당자가 없는 업무'),
    state: z.enum(['open', 'done']).optional().describe('open은 남은 업무, done은 완료한 업무. 비우면 둘 다'),
    cursor: z.string().optional().describe('이전 답의 nextCursor'),
  }),
  annotations: READ,
}, ({ q, projectId, assigneeId, state, cursor }) => reply(async () => page(await api<Page<Task>>(`/tasks/search${query({ q, projectId, assigneeId, state, cursor })}`))));

server.registerTool('get_task', {
  title: '업무 상세', description: '업무 하나의 설명과 최근 댓글 50건까지를 본다. 업무 번호(WEB-12)로도 찾는다.', inputSchema: z.object({ taskId: taskRef }), annotations: READ,
}, ({ taskId }) => reply(async () => {
  const task = await api<Task>(`/tasks/${taskId}`);
  const comments = await api<Page<Comment>>(`/tasks/${task.id}/comments`);
  return {
    ...brief(task), description: task.description, projectId: task.project.id, statusId: task.status.id, createdAt: task.createdAt,
    recentComments: comments.items.map((comment) => ({ author: comment.author.name, body: comment.body, createdAt: comment.createdAt })),
    moreComments: comments.nextCursor !== null,
  };
}));

server.registerTool('create_task', {
  title: '업무 등록', description: '업무를 등록한다. 제목만 줘도 되고, 그러면 마지막에 쓴 프로젝트에 "할 일" 상태로, 나를 담당자로 등록된다. 관리자의 토큰이면 담당자 없이 등록된다.',
  inputSchema: z.object({
    title: z.string().min(1).max(200).describe('제목'),
    description: z.string().max(20000).optional().describe('설명. 마크다운으로 쓴다'),
    projectId: id('등록할 프로젝트. 비우면 마지막에 쓴 프로젝트').optional(),
    typeId: id('유형. 비우면 기타').optional(),
    bundleId: id('묶음').optional(),
    assigneeId: id('담당자. 그 프로젝트의 멤버여야 한다').nullable().optional().describe('담당자의 id. null이면 담당자 없이 등록, 비우면 나(관리자면 담당자 없음)'),
    dueDate: z.iso.date().optional().describe('마감일(YYYY-MM-DD)'),
  }),
  annotations: WRITE,
}, (body) => reply(async () => {
  const task = await api<Task>('/tasks', 'POST', body);
  return { ...brief(task), description: task.description };
}));

server.registerTool('update_task', {
  title: '업무 수정', description: '업무의 제목, 설명, 상태, 유형, 묶음, 담당자, 마감일을 고친다. 준 것만 바뀐다. 완료로 바꾸려면 get_project에서 kind가 done인 상태의 id를 statusId에 넣는다.',
  inputSchema: z.object({
    taskId: taskRef,
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(20000).optional().describe('설명. 마크다운으로 쓴다'),
    statusId: id('상태').optional(),
    typeId: id('유형').optional(),
    bundleId: z.uuid().nullable().optional().describe('묶음의 id. null이면 묶음에서 뺀다'),
    assigneeId: z.uuid().nullable().optional().describe('담당자의 id. null이면 담당자를 비운다'),
    dueDate: z.iso.date().nullable().optional().describe('마감일(YYYY-MM-DD). null이면 마감일을 지운다'),
  }),
  annotations: { ...WRITE, idempotentHint: true },
}, ({ taskId, ...body }) => reply(async () => {
  const task = await api<Task>(`/tasks/${await taskIdOf(taskId)}`, 'PATCH', body);
  return { ...brief(task), description: task.description };
}));

server.registerTool('add_comment', {
  title: '댓글 달기', description: '업무에 댓글을 단다. 단 댓글은 일감 화면에서만 고치거나 지울 수 있다.',
  inputSchema: z.object({ taskId: taskRef, body: z.string().min(1).max(5000).describe('댓글') }), annotations: WRITE,
}, ({ taskId: ref, body }) => reply(async () => {
  const taskId = await taskIdOf(ref);
  const comment = await api<Comment>(`/tasks/${taskId}/comments`, 'POST', { body });
  return { id: comment.id, body: comment.body, createdAt: comment.createdAt, url: `${base}/tasks/${taskId}` };
}));

server.registerTool('trash_task', {
  title: '업무를 휴지통으로', description: '업무를 휴지통으로 옮긴다. 완전히 지우는 것이 아니다. 되돌리기와 완전 삭제는 일감 화면의 프로젝트 설정 > 휴지통에서 한다. 사용자가 지우라고 한 업무만 옮긴다.',
  inputSchema: z.object({ taskId: taskRef }), annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
}, ({ taskId }) => reply(async () => {
  // 무엇을 옮겼는지 알려 주려고 먼저 읽는다.
  const task = await api<Task>(`/tasks/${taskId}`);
  await api<void>(`/tasks/${task.id}`, 'DELETE');
  return { trashed: { id: task.id, key: task.key, title: task.title, project: task.project.name }, restore: `${base}/projects/${task.project.id}/settings` };
}));

await server.connect(new StdioServerTransport());
