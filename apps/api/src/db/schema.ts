import type { Change, Role, StatusKind, TypeKind } from '@ilgam/contract';
import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, customType, date, doublePrecision, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
// 목록의 다음 쪽 위치를 JS Date로 주고받으므로 밀리초까지만 저장한다.
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const createdAt = () => time('created_at').notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  loginId: text('login_id').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  isAdmin: boolean('is_admin').notNull().default(false),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  lastProjectId: uuid('last_project_id'),
  // 새 소식을 어디까지 확인했는지. 이 번호 뒤에 생긴 이력이 새 소식이다.
  seenActivityId: bigint('seen_activity_id', { mode: 'number' }).notNull().default(0),
  // 마감 전날 푸시 알림을 마지막으로 처리한 날(한국 시간). 서버를 다시 켜도 같은 날 두 번 보내지 않게 한다.
  duePushedOn: date('due_pushed_on', { mode: 'string' }),
  deactivatedAt: time('deactivated_at'),
  createdAt: createdAt(),
}, (t) => [
  // 관리자는 설치할 때 만든 계정 하나뿐이다. 다른 계정이 관리자가 되지 못하게 DB에서 막는다.
  uniqueIndex('users_single_admin').on(t.isAdmin).where(sql`${t.isAdmin}`),
]);

export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: time('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index().on(t.userId)]);

/** 푸시 알림에 서명하는 키. 처음 쓸 때 한 번 만들어 그대로 쓴다. 바뀌면 기기의 구독을 모두 다시 받아야 한다. */
export const pushKeys = pgTable('push_keys', {
  // 한 줄만 둔다.
  id: boolean('id').primaryKey().default(true),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  createdAt: createdAt(),
}, (t) => [check('push_keys_single', sql`${t.id}`)]);

/** 푸시 알림을 받기로 한 기기. 로그인(세션)에 매여 있어, 로그아웃하거나 세션이 끊기면 함께 지워진다. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: id(),
  sessionId: uuid('session_id').notNull().unique().references(() => sessions.id, { onDelete: 'cascade' }),
  // 주소를 아는 사람은 이 기기에 알림을 보낼 수 있다. 응답과 로그에 넣지 않는다.
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
});

/**
 * 브라우저 밖(MCP 등)에서 쓰는 개인 토큰. 토큰 값이 아니라 해시만 둔다.
 * 비밀번호를 바꾸거나 재설정하면 세션과 함께 지운다.
 */
export const apiTokens = pgTable('api_tokens', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  lastUsedAt: time('last_used_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.userId)]);

export const accountLinks = pgTable('account_links', {
  id: id(),
  kind: text('kind').$type<'invite' | 'reset'>().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: uuid('user_id').references(() => users.id),
  projectIds: uuid('project_ids').array().notNull().default(sql`'{}'`),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
  createdAt: createdAt(),
});

export const projects = pgTable('projects', {
  id: id(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  isPublic: boolean('is_public').notNull().default(false),
  // 업무 번호 앞에 붙는 키(WEB-12의 WEB). 보관한 프로젝트의 키도 다른 프로젝트가 쓸 수 없다.
  key: text('key').notNull().unique(),
  // 다음에 등록할 업무가 받을 번호. 업무를 지워도 줄이지 않아 번호를 다시 쓰지 않는다.
  nextTaskNumber: integer('next_task_number').notNull().default(1),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  // 값이 있으면 보관한 프로젝트다. 관리자가 되돌리기 전에는 누구에게도 보이지 않는다.
  archivedAt: time('archived_at'),
  archivedBy: uuid('archived_by').references(() => users.id),
}, (t) => [
  check('projects_archived_pair', sql`(${t.archivedAt} is null) = (${t.archivedBy} is null)`),
  check('projects_key_format', sql`${t.key} ~ '^[A-Z][A-Z0-9]{1,9}$'`),
]);

export const projectMembers = pgTable('project_members', {
  projectId: uuid('project_id').notNull().references(() => projects.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  role: text('role').$type<Role>().notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index().on(t.userId)]);

export const projectStatuses = pgTable('project_statuses', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  kind: text('kind').$type<StatusKind>().notNull(),
  name: text('name').notNull(),
  position: integer('position').notNull(),
}, (t) => [unique().on(t.projectId, t.id), unique().on(t.projectId, t.name)]);

export const projectTypes = pgTable('project_types', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  kind: text('kind').$type<TypeKind>().notNull(),
  name: text('name').notNull(),
  position: integer('position').notNull(),
}, (t) => [unique().on(t.projectId, t.id), unique().on(t.projectId, t.name)]);

/** 프로젝트에 연결한 Slack 웹훅. 주소를 아는 사람은 누구나 채널에 글을 보낼 수 있어, 프로젝트를 읽을 때 딸려 나가지 않게 따로 둔다. */
export const projectSlack = pgTable('project_slack', {
  projectId: uuid('project_id').primaryKey().references(() => projects.id),
  webhookUrl: text('webhook_url').notNull(),
  // 마감 전날 알림을 마지막으로 처리한 날(한국 시간). 다시 켜도 같은 날 두 번 보내지 않게 한다.
  dueSentOn: date('due_sent_on', { mode: 'string' }),
  createdAt: createdAt(),
});

export const bundles = pgTable('bundles', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [unique().on(t.projectId, t.id), unique().on(t.projectId, t.name)]);

export const tasks = pgTable('tasks', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  // 프로젝트 안에서 등록한 순서대로 받는 번호. 프로젝트의 키와 이어 업무 번호(WEB-12)로 쓴다.
  number: integer('number').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  typeId: uuid('type_id').notNull(),
  statusId: uuid('status_id').notNull(),
  bundleId: uuid('bundle_id'),
  // 현황판 칸 안의 자리. 작을수록 위다. 새로 놓을 때 -(지금 시각)을 넣어 맨 위로 보내고, 사이에 놓을 때는 양옆의 중간값을 넣는다.
  boardOrder: doublePrecision('board_order').notNull().default(sql`(-extract(epoch from clock_timestamp()) * 1000)`),
  assigneeId: uuid('assignee_id').references(() => users.id),
  dueDate: date('due_date', { mode: 'string' }),
  startedAt: time('started_at'),
  completedAt: time('completed_at'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: time('updated_at').notNull().defaultNow(),
  // 값이 있으면 휴지통에 있는 업무다.
  deletedAt: time('deleted_at'),
  deletedBy: uuid('deleted_by').references(() => users.id),
}, (t) => [
  // 다른 프로젝트의 상태, 유형, 묶음이 들어가지 않게 한다.
  foreignKey({ columns: [t.projectId, t.statusId], foreignColumns: [projectStatuses.projectId, projectStatuses.id] }),
  foreignKey({ columns: [t.projectId, t.typeId], foreignColumns: [projectTypes.projectId, projectTypes.id] }),
  foreignKey({ columns: [t.projectId, t.bundleId], foreignColumns: [bundles.projectId, bundles.id] }),
  // 현황판의 한 칸을 놓인 순서대로 읽는다.
  index().on(t.projectId, t.statusId, t.boardOrder),
  // 완료 칸은 최근에 끝낸 순으로 읽는다.
  index().on(t.projectId, t.statusId, t.completedAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
  index().on(t.bundleId),
  // 번호는 프로젝트 안에서 겹치지 않는다. 번호로 업무를 찾을 때도 쓴다.
  unique().on(t.projectId, t.number),
  check('tasks_deleted_pair', sql`(${t.deletedAt} is null) = (${t.deletedBy} is null)`),
  index().on(t.assigneeId, t.dueDate),
  // 제목과 설명에 든 글자로 찾는다. gin_trgm_ops는 0010에서 켠 pg_trgm의 것이다.
  index('tasks_search').using('gin', t.title.op('gin_trgm_ops'), t.description.op('gin_trgm_ops')),
  // 검색 화면은 최근에 등록한 순으로 읽는다.
  index().on(t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
]);

/** 업무에 단 댓글. 업무를 완전히 지우면 함께 지워진다. */
export const comments = pgTable('comments', {
  id: id(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  createdAt: createdAt(),
  // 고친 적이 있으면 마지막으로 고친 때
  editedAt: time('edited_at'),
}, (t) => [
  // 업무의 댓글을 최근에 쓴 순으로 읽고, 업무마다 몇 개인지 센다.
  index().on(t.taskId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
]);

const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/**
 * 업무에 붙인 파일. 내용을 DB에 함께 둬서 백업 명령 하나에 파일까지 들어간다. 업무를 완전히 지우면 함께 지워진다.
 * content는 크다. 목록을 읽을 때는 고르지 않는다.
 */
export const taskFiles = pgTable('task_files', {
  id: id(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  uploaderId: uuid('uploader_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  size: integer('size').notNull(),
  content: bytes('content').notNull(),
  createdAt: createdAt(),
}, (t) => [
  // 업무의 파일을 올린 순으로 읽고, 업무마다 몇 개인지 센다.
  index().on(t.taskId, t.createdAt, t.id),
]);

/** 관리자가 추가한 임시공휴일 */
export const holidays = pgTable('holidays', {
  id: id(),
  date: date('date', { mode: 'string' }).notNull().unique(),
  name: text('name').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
});

// 원본이 지워져도 이력은 남아야 하므로 project_id와 task_id에는 외래 키를 걸지 않는다.
export const activityLogs = pgTable('activity_logs', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  projectId: uuid('project_id'),
  taskId: uuid('task_id'),
  actorId: uuid('actor_id').references(() => users.id),
  action: text('action').notNull(),
  changes: jsonb('changes').$type<Change[]>().notNull(),
  createdAt: createdAt(),
}, (t) => [
  index().on(t.taskId, t.id),
  index().on(t.projectId, t.id),
  // 프로젝트 이력과 새 소식은 이력의 작은 일부만 본다. 조건은 common/activity.ts의 projectFeed와 같아야 한다.
  index('activity_logs_feed').on(t.id).where(sql`${t.taskId} is null or ${t.action} in ('task.deleted', 'task.restored', 'task.purged')`),
]);
