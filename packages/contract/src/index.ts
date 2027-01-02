import { z } from 'zod';

/** DB가 글에 받지 못하는 글자(NUL)는 여기서 거른다. */
const storable = (value: string) => !value.includes('\u0000');
const UNSTORABLE = '쓸 수 없는 글자가 들어 있습니다.';
const required = (label: string, max: number) =>
  z.string({ error: `${label} 입력하세요.` }).trim().min(1, `${label} 입력하세요.`).max(max, `${max}자까지 입력할 수 있습니다.`).refine(storable, UNSTORABLE);
/** 비워도 되는 긴 글 */
const free = (max: number) => z.string().max(max, `${max}자까지 입력할 수 있습니다.`).refine(storable, UNSTORABLE);
const uuid = z.uuid('잘못된 값입니다.');
// DB에는 0년이 없어 0000년은 받지 않는다.
const date = z.iso.date('날짜 형식이 올바르지 않습니다.').refine((value) => !value.startsWith('0000'), '날짜 형식이 올바르지 않습니다.');
const password = z.string({ error: '비밀번호를 입력하세요.' }).min(10, '비밀번호는 10자 이상이어야 합니다.').max(200, '200자까지 입력할 수 있습니다.');

export const loginIdSchema = z
  .string({ error: '아이디를 입력하세요.' })
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,30}$/, '아이디는 영문 소문자, 숫자, . _ - 로 3~30자여야 합니다.');
export const passwordSchema = password;

export const loginBody = z.object({
  loginId: z.string({ error: '아이디를 입력하세요.' }).trim().toLowerCase().min(1, '아이디를 입력하세요.').max(100),
  password: z.string({ error: '비밀번호를 입력하세요.' }).min(1, '비밀번호를 입력하세요.').max(200),
});
export const updateMeBody = z.object({ name: required('이름을', 30) });
export const changePasswordBody = z.object({
  currentPassword: z.string({ error: '현재 비밀번호를 입력하세요.' }).min(1, '현재 비밀번호를 입력하세요.').max(200),
  newPassword: password,
});
export const acceptInviteBody = z.object({ loginId: loginIdSchema, name: required('이름을', 30), password });
export const acceptResetBody = z.object({ password });
export const createInviteBody = z.object({ projectIds: z.array(uuid).max(100).default([]) });

/** 프로젝트의 키. 업무 번호(WEB-12) 앞에 붙는다. 소문자로 넣어도 대문자로 바꾼다. */
export const projectKey = z.string({ error: '키를 입력하세요.' }).trim().toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, '키는 영문으로 시작하는 영문·숫자 2~10자여야 합니다.');
/** 업무 번호의 모양(WEB-12). 숫자는 9자리까지라 DB의 정수에 들어간다. */
export const TASK_KEY = /^([A-Za-z][A-Za-z0-9]{1,9})-([1-9][0-9]{0,8})$/;

export const createProjectBody = z.object({
  name: required('프로젝트 이름을', 50),
  key: projectKey,
  description: free(2000).default(''),
  isPublic: z.boolean().default(false),
});
export const updateProjectBody = z.object({
  name: required('프로젝트 이름을', 50).optional(),
  /** 관리자만 바꾼다. 바꾸면 그 프로젝트의 모든 업무 번호가 새 키로 보인다. */
  key: projectKey.optional(),
  description: free(2000).optional(),
  isPublic: z.boolean().optional(),
});
export const memberBody = z.object({ role: z.enum(['manager', 'member']) });

export const bundleBody = z.object({
  name: required('묶음 이름을', 50),
  description: free(2000).default(''),
});
export const updateBundleBody = z.object({
  name: required('묶음 이름을', 50).optional(),
  description: free(2000).optional(),
});

/** 관리자가 추가하는 임시공휴일 */
export const holidayBody = z.object({ date, name: required('이름을', 30) });

/** 프로젝트에 추가하는 상태나 유형 */
export const optionBody = z.object({ name: required('이름을', 20) });
export const reorderBody = z.object({ ids: z.array(uuid).max(50) });
export const removeOptionQuery = z.object({ moveTo: uuid.optional() });

export const slackBody = z.object({
  webhookUrl: z.string({ error: '웹훅 주소를 입력하세요.' }).trim()
    .regex(/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]{8,100}$/, 'https://hooks.slack.com/services/로 시작하는 웹훅 주소를 넣으세요.'),
});

/** 쉼표로 이은 id 목록 */
const idList = z.string().max(1200).transform((value) => value.split(',')).pipe(z.array(uuid).max(30));
/** none은 묶음에 넣지 않았거나 담당자가 없는 업무 */
const idOrNone = z.union([uuid, z.literal('none')]);
/** 현황판을 거르는 조건 */
const boardFilter = { bundleId: idOrNone.optional(), assigneeId: idOrNone.optional(), typeIds: idList.optional() };
export const boardQuery = z.object(boardFilter);

export const createTaskBody = z.object({
  title: required('제목을', 200),
  description: free(20000).optional(),
  projectId: uuid.optional(),
  typeId: uuid.optional(),
  bundleId: uuid.nullable().optional(),
  assigneeId: uuid.nullable().optional(),
  dueDate: date.nullable().optional(),
});
export const updateTaskBody = z.object({
  title: required('제목을', 200).optional(),
  description: free(20000).optional(),
  typeId: uuid.optional(),
  statusId: uuid.optional(),
  /** 현황판에서 이 업무 바로 앞에 놓는다. null이면 칸 맨 아래에 놓는다. */
  beforeId: uuid.nullable().optional(),
  /** 현황판에서 이 업무 바로 뒤에 놓는다. beforeId와 함께 쓸 수 없다. */
  afterId: uuid.optional(),
  bundleId: uuid.nullable().optional(),
  assigneeId: uuid.nullable().optional(),
  dueDate: date.nullable().optional(),
}).refine((body) => body.beforeId === undefined || body.afterId === undefined, { path: ['afterId'], message: '앞과 뒤를 함께 정할 수 없습니다.' });
/** 마감으로 거르는 범위(한국 시간). late는 지난 마감, today는 오늘, week는 내일부터 이번 주 일요일까지 */
export const DUE_RANGES = ['late', 'today', 'week'] as const;
export type DueRange = (typeof DUE_RANGES)[number];
/** 그날이 든 주의 일요일. 한 주는 월요일부터 일요일까지로 본다. */
export function weekEnd(today: string): string {
  const at = new Date(today);
  at.setUTCDate(at.getUTCDate() + ((7 - at.getUTCDay()) % 7));
  return at.toISOString().slice(0, 10);
}

/** 한 번에 바꿀 수 있는 업무 수 */
export const TASKS_PER_CHANGE = 100;
/** 여러 업무를 한 번에 바꾼다. 되돌릴 때 업무마다 이전 값이 달라 값을 업무마다 적는다. */
export const updateTasksBody = z.object({
  tasks: z.array(z.object({
    id: uuid,
    statusId: uuid.optional(),
    bundleId: uuid.nullable().optional(),
    assigneeId: uuid.nullable().optional(),
    dueDate: date.nullable().optional(),
    /** 되돌릴 때 놓을 예전 자리(Task.order). 상태와 함께 줄 때만 쓴다. 비우면 옮겨 간 칸의 맨 위에 놓는다. */
    order: z.number().optional(),
  })).min(1, '바꿀 업무를 고르세요.').max(TASKS_PER_CHANGE, `한 번에 ${TASKS_PER_CHANGE}개까지 바꿀 수 있습니다.`)
    .refine((list) => new Set(list.map(({ id }) => id)).size === list.length, '같은 업무가 두 번 들어 있습니다.'),
  /** 방금 바꾼 것을 되돌리는 요청. 배정이나 완료를 다시 알리지 않는다. */
  undo: z.boolean().default(false),
});
export const taskQuery = z.object({
  projectId: uuid.optional(),
  assignee: z.literal('me').optional(),
  due: z.enum(DUE_RANGES).optional(),
  ...boardFilter,
  /** 현황판의 한 칸(상태). 그 칸의 업무를 놓인 순서대로, 완료 칸은 최근에 끝낸 순으로 준다. projectId가 있어야 한다. */
  column: uuid.optional(),
  done: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  /** 휴지통. 프로젝트 관리자만 볼 수 있고 projectId가 있어야 한다. */
  deleted: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  cursor: z.string().max(500).optional(),
});
/** 볼 수 있는 모든 프로젝트에서 업무를 찾는 조건. 낱말이 업무 번호(WEB-12)면 그 번호의 업무도 찾는다. 최근에 등록한 순으로 주고, 휴지통의 업무는 찾지 않는다. */
export const searchQuery = z.object({
  /** 제목이나 설명에 든 글자. 띄어 쓴 낱말은 모두 들어 있어야 한다. 비우면 조건에 맞는 업무를 모두 준다. */
  q: z.string().trim().max(100, '100자까지 입력할 수 있습니다.').refine(storable, UNSTORABLE).optional(),
  projectId: uuid.optional(),
  ...boardFilter,
  /** open은 남은 업무, done은 완료한 업무. 비우면 둘 다 준다. */
  state: z.enum(['open', 'done']).optional(),
  cursor: z.string().max(500).optional(),
});
/** 푸시 알림을 보내 주는 곳. 서버가 이 주소로 요청을 보내므로 브라우저 회사의 주소만 받는다. */
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
const pushEndpoint = z.string().max(1000).refine((value) => {
  const url = URL.canParse(value) ? new URL(value) : null;
  return !!url && url.protocol === 'https:' && !url.username && !url.password && PUSH_HOSTS.test(url.hostname);
}, '알림을 받을 수 없는 주소입니다.');
const pushKey = (min: number, max: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${min},${max}}$`), '잘못된 값입니다.');
/** 브라우저가 만들어 준, 이 기기로 알림을 보내는 데 쓰는 값 */
export const pushSubscriptionBody = z.object({ endpoint: pushEndpoint, keys: z.object({ p256dh: pushKey(80, 100), auth: pushKey(16, 40) }) });
export const pushUnsubscribeBody = z.object({ endpoint: z.string().max(1000) });
/** 올리는 파일의 이름. 내용은 요청 본문에 그대로 싣는다. 경로와 줄바꿈 같은 글자는 이름에 쓸 수 없다. */
export const fileQuery = z.object({
  // macOS는 한글 이름을 자모로 풀어서 보낸다. 다른 기기에서도 온전히 보이게 합쳐 둔다.
  name: z.string({ error: '파일 이름이 없습니다.' }).transform((value) => value.normalize('NFC')).pipe(z.string().trim().min(1, '파일 이름이 없습니다.').max(200, '파일 이름은 200자까지입니다.')
    .regex(/^[^\\/\p{Cc}]+$/u, '파일 이름에 쓸 수 없는 글자가 들어 있습니다.')),
});
/** 브라우저 밖(MCP 등)에서 쓰는 개인 토큰의 이름. 어디에 쓰는 토큰인지 알아보려고 붙인다. */
export const createTokenBody = z.object({ name: required('토큰 이름을', 30) });
export const commentBody = z.object({ body: required('댓글을', 5000) });
export const cursorQuery = z.object({ cursor: z.string().max(500).optional() });

export type LoginBody = z.input<typeof loginBody>;
export type UpdateMeBody = z.input<typeof updateMeBody>;
export type ChangePasswordBody = z.input<typeof changePasswordBody>;
export type AcceptInviteBody = z.input<typeof acceptInviteBody>;
export type AcceptResetBody = z.input<typeof acceptResetBody>;
export type CreateInviteBody = z.input<typeof createInviteBody>;
export type CreateProjectBody = z.input<typeof createProjectBody>;
export type UpdateProjectBody = z.input<typeof updateProjectBody>;
export type BundleBody = z.input<typeof bundleBody>;
export type UpdateBundleBody = z.input<typeof updateBundleBody>;
export type HolidayBody = z.input<typeof holidayBody>;
export type OptionBody = z.input<typeof optionBody>;
export type SlackBody = z.input<typeof slackBody>;
export type CreateTaskBody = z.input<typeof createTaskBody>;
export type UpdateTaskBody = z.input<typeof updateTaskBody>;
export type UpdateTasksBody = z.input<typeof updateTasksBody>;
export type CommentBody = z.input<typeof commentBody>;
export type PushSubscriptionBody = z.input<typeof pushSubscriptionBody>;

export type Role = 'manager' | 'member';
export type StatusKind = 'todo' | 'in_progress' | 'done' | 'custom';
export type TypeKind = 'feature' | 'bug' | 'doc' | 'other' | 'custom';
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'LOGIN_FAILED'
  | 'FORBIDDEN'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'LINK_EXPIRED'
  | 'TOO_MANY_ATTEMPTS'
  | 'SLACK_FAILED'
  | 'PUSH_FAILED'
  | 'INTERNAL';

export interface ApiErrorBody { code: ErrorCode; message: string; fields?: Record<string, string> }
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface Me { id: string; loginId: string; name: string; isAdmin: boolean; mustChangePassword: boolean; lastProjectId: string | null }
export interface User { id: string; loginId: string; name: string; isAdmin: boolean; createdAt: string }
/** 어떤 멤버에게 프로젝트가 어떻게 지정돼 있는지. role이 null이면 그 프로젝트에 속하지 않는다. */
export interface UserProject { id: string; name: string; isPublic: boolean; role: Role | null }
export interface LinkCreated { url: string; expiresAt: string }
export interface LinkInfo { kind: 'invite' | 'reset'; expiresAt: string; loginId: string | null }
export interface Invite { id: string; createdAt: string; expiresAt: string; projects: { id: string; name: string }[] }
/** 관리자가 추가한 임시공휴일. 정해진 공휴일은 화면에 담겨 있다. */
export interface Holiday { id: string; date: string; name: string }
export interface ProjectSummary { id: string; name: string; key: string; description: string; isPublic: boolean; canEdit: boolean; canManage: boolean }
/** 보관한 프로젝트. 관리자만 보고, 되돌리거나 완전히 지운다. */
export interface ArchivedProject { id: string; name: string; key: string; description: string; archivedAt: string; archivedBy: { id: string; name: string } | null; taskCount: number }
export interface ProjectMember { id: string; name: string; loginId: string; role: Role }
export interface ProjectOption { id: string; name: string; kind: StatusKind | TypeKind }
export interface ProjectDetail extends ProjectSummary {
  statuses: { id: string; name: string; kind: StatusKind }[];
  types: { id: string; name: string; kind: TypeKind }[];
  members: ProjectMember[];
}
/** 연결한 Slack 웹훅. 주소는 끝 네 글자만 보인다. 연결하지 않았으면 null */
export interface Slack { webhook: string | null }
/** 상태 종류별 업무 수. 휴지통의 업무는 세지 않는다. */
export type StatusCounts = Record<StatusKind, number>;
export interface Bundle { id: string; name: string; description: string; counts: StatusCounts }
/** all은 프로젝트 전체, none은 묶음에 넣지 않은 업무 */
export interface BundleList { items: Bundle[]; all: StatusCounts; none: StatusCounts }
/** 볼 수 있는 모든 프로젝트의 묶음을 한꺼번에 읽을 때의 프로젝트 하나 */
export interface ProjectBundles extends BundleList { projectId: string }
/** 내가 맡은 남은 업무의 수. all은 마감일이 없거나 먼 업무까지 모두 센 수다. */
export type MyCounts = Record<'all' | DueRange, number>;
/**
 * 현황판의 개수. 거른 조건을 반영한다. 다만 사람별 수는 담당자 조건을, 묶음별 수는 묶음 조건을, 유형별 수(count)는 유형 조건을 빼고 센다(고르기 전에 몇 건인지 보이려고).
 * total은 아무것도 거르지 않은 유형별 수로, 많이 쓰는 순서를 정하는 데 쓴다. 휴지통의 업무는 세지 않는다.
 */
export interface BoardSummary {
  columns: { statusId: string; count: number }[];
  people: { assigneeId: string | null; statusId: string; count: number }[];
  bundles: { bundleId: string | null; statusId: string; count: number }[];
  types: { typeId: string; count: number; total: number }[];
}
export interface Task {
  id: string;
  /** 업무 번호(WEB-12). 프로젝트의 키와 프로젝트 안의 번호를 이은 것이다. 번호는 바뀌지 않지만 키는 관리자가 바꿀 수 있다. */
  key: string;
  title: string;
  description: string;
  project: { id: string; name: string; key: string };
  type: { id: string; name: string; kind: TypeKind };
  status: { id: string; name: string; kind: StatusKind };
  bundle: { id: string; name: string } | null;
  /** 현황판 칸 안의 자리. 작을수록 위에 놓인다. */
  order: number;
  assignee: { id: string; name: string; isProjectMember: boolean } | null;
  dueDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 휴지통에 있을 때만 값이 있다. */
  deletedAt: string | null;
  deletedBy: { id: string; name: string } | null;
  /** 달린 댓글 수 */
  commentCount: number;
  /** 붙인 파일 수 */
  fileCount: number;
  canEdit: boolean;
}
/** 업무에 단 댓글. 쓴 사람이 고치고 지우며, 프로젝트 관리자는 남의 댓글도 지울 수 있다. */
export interface Comment {
  id: string;
  body: string;
  author: { id: string; name: string };
  createdAt: string;
  /** 고친 적이 있으면 마지막으로 고친 때 */
  editedAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
}
/** 업무에 붙인 파일. 내용은 /files/:id에서 내려받는다. */
export interface TaskFile {
  id: string;
  name: string;
  /** 바이트 */
  size: number;
  uploader: { id: string; name: string };
  createdAt: string;
  canDelete: boolean;
}
/** 파일 하나의 크기 한도(바이트)와 업무 하나에 붙일 수 있는 수 */
export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILES_PER_TASK = 20;
/** 개인 토큰. 토큰 값은 만들 때 한 번만 보이고 다시 볼 수 없다. */
export interface ApiToken { id: string; name: string; createdAt: string; lastUsedAt: string | null }
export interface ApiTokenCreated extends ApiToken { token: string }
/** 한 사람이 만들 수 있는 개인 토큰 수 */
export const TOKENS_PER_USER = 10;
/** 푸시 알림 구독에 쓰는 서버의 공개 키 */
export interface PushKey { publicKey: string }
/** 기기에 보내는 알림. url은 눌렀을 때 열 화면의 경로다. */
export interface PushMessage { title: string; body: string; url: string }
export interface Change { field: string; from: string | null; to: string | null }
/** 새 소식. count는 마지막으로 확인한 뒤 다른 사람이 바꾼 것의 수(100까지만 센다), seenId는 마지막으로 확인한 이력의 번호 */
export interface Unread { count: number; seenId: number }
/** project는 여러 프로젝트의 이력을 한데 모은 새 소식에서만 들어 있다. */
export interface Activity {
  id: string;
  action: string;
  actor: { id: string; name: string } | null;
  changes: Change[];
  createdAt: string;
  project?: { id: string; name: string };
}
