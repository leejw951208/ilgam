import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import type { SlackSend } from '../src/projects/slack-send.js';
import type { PushSend } from '../src/push/push-send.js';
import { DB, openDb, type Db } from '../src/db/db.js';

const server = process.env.TEST_DATABASE_SERVER ?? 'postgres://ilgam:ilgam@localhost:5433';
export const ORIGIN = 'http://localhost:3000';
export const ADMIN = { loginId: 'admin', password: 'admin-password' };
export const PASSWORD = 'member-password';

export const config: Config = {
  databaseUrl: `${server}/ilgam_test`,
  appUrl: new URL(ORIGIN),
  adminId: ADMIN.loginId,
  adminPassword: ADMIN.password,
  port: 0,
};

export interface TestApp { app: INestApplication; db: Db }

export async function startApp(
  send: SlackSend = async () => { throw new Error('테스트에서는 Slack으로 보내지 않는다'); },
  push: PushSend = async () => { throw new Error('테스트에서는 푸시 알림을 보내지 않는다'); },
): Promise<TestApp> {
  const client = new pg.Client({ connectionString: `${server}/ilgam` });
  await client.connect();
  const found = await client.query("select 1 from pg_database where datname = 'ilgam_test'");
  if (!found.rowCount) await client.query('create database ilgam_test');
  await client.end();
  const db = await openDb(config.databaseUrl);
  await db.execute(sql`truncate users, sessions, account_links, projects, project_members, project_statuses, project_types, tasks, holidays, activity_logs cascade`);
  await db.$client.end();
  const app = await createApp(config, false, send, push);
  await app.init();
  return { app, db: app.get<Db>(DB) };
}

/** 쿠키를 기억하는 사용자 하나. 값을 바꾸는 요청에는 Origin을 붙인다. */
export class Client {
  private agent;
  constructor(app: INestApplication) {
    this.agent = request.agent(app.getHttpServer());
  }
  get(path: string) { return this.agent.get('/api' + path); }
  post(path: string, body: object = {}) { return this.agent.post('/api' + path).set('Origin', ORIGIN).send(body); }
  put(path: string, body: object = {}) { return this.agent.put('/api' + path).set('Origin', ORIGIN).send(body); }
  patch(path: string, body: object = {}) { return this.agent.patch('/api' + path).set('Origin', ORIGIN).send(body); }
  delete(path: string) { return this.agent.delete('/api' + path).set('Origin', ORIGIN); }
  /** 파일 내용을 본문에 그대로 실어 올린다. */
  upload(path: string, content: Buffer | string, type = 'application/octet-stream') {
    return this.agent.post('/api' + path).set('Origin', ORIGIN).set('Content-Type', type).send(content);
  }
  /** 내려받은 내용을 글자로 바꾸지 않고 그대로 받는다. */
  download(path: string) {
    return this.agent.get('/api' + path).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
  }
  login(loginId: string, password: string) { return this.post('/auth/login', { loginId, password }); }
}

/** 첫 비밀번호 변경까지 마친 관리자 */
export async function adminClient(app: INestApplication): Promise<Client> {
  const client = new Client(app);
  await client.login(ADMIN.loginId, ADMIN.password).expect(200);
  await client.put('/me/password', { currentPassword: ADMIN.password, newPassword: 'changed-password' }).expect(204);
  return client;
}

/** 테스트에서 만드는 프로젝트마다 다른 키를 준다. */
let keys = 0;
export const key = () => `K${++keys}`;

export const tokenOf = (url: string) => url.split('/').at(-1)!;

export async function join(app: INestApplication, admin: Client, loginId: string, projectIds: string[] = []) {
  const invite = await admin.post('/invites', { projectIds }).expect(201);
  const client = new Client(app);
  const me = await client
    .post(`/links/${tokenOf(invite.body.url)}`, { loginId, name: `이름 ${loginId}`, password: PASSWORD })
    .expect(201);
  return { client, id: me.body.id as string };
}
