import type { PushMessage } from '@ilgam/contract';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config.js';
import { DB, type Db } from '../db/db.js';
import { projectMembers, projects, pushKeys, pushSubscriptions, sessions, tasks, users } from '../db/schema.js';
import { seoulClock, taskKey } from '../projects/slack.service.js';
import { newPushKeys, PUSH_SEND, PushError, type PushKeys, type PushSend, type PushTarget } from './push-send.js';

const DUE_HOUR = 9;
/** 마감 전날 알림에 제목을 적는 업무 수 */
const DUE_TITLES = 3;
/** 알림 한 건은 4KB를 넘을 수 없다. 한글 한 글자가 3바이트라 글을 이만큼만 싣는다. */
const BODY_LIMIT = 300;

const short = (text: string, limit: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
};

/** 오늘의 마감 전날 알림 시각이 지났으면 오늘 날짜 */
const passedDue = (now: Date) => {
  const { today, hour } = seoulClock(now);
  return hour >= DUE_HOUR ? today : null;
};

/** 알림을 받기로 한 기기로 푸시 알림을 보낸다. 보내지 못해도 업무 저장에는 영향이 없다. */
@Injectable()
export class PushService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Push');
  private readonly pending = new Set<Promise<void>>();
  private timer?: NodeJS.Timeout;
  private loaded?: Promise<PushKeys>;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(PUSH_SEND) private readonly send: PushSend,
  ) {}

  onApplicationBootstrap() {
    const check = () => this.track(this.remindDue(new Date()));
    check();
    this.timer = setInterval(check, 60_000);
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.settle();
  }

  /** 보내는 중인 알림이 끝나기를 기다린다. */
  async settle(): Promise<void> {
    while (this.pending.size) await Promise.all(this.pending);
  }

  /** 서명 키. 없으면 만든다. 여러 요청이 함께 처음 불러도 하나만 남는다. */
  keys(): Promise<PushKeys> {
    this.loaded ??= (async () => {
      await this.db.insert(pushKeys).values(newPushKeys()).onConflictDoNothing();
      const [row] = await this.db.select({ publicKey: pushKeys.publicKey, privateKey: pushKeys.privateKey }).from(pushKeys);
      return row!;
    })().catch((error: unknown) => {
      this.loaded = undefined;
      throw error;
    });
    return this.loaded;
  }

  /** 이 로그인의 기기를 알림 받을 곳으로 적는다. 같은 기기를 다른 로그인이 쓰고 있었으면 이 로그인으로 옮긴다. 앱을 열 때마다 다시 불린다. */
  async subscribe(sessionId: string, userId: string, target: PushTarget, now = new Date()): Promise<void> {
    await this.quietly(async () => {
      const fresh = await this.db.transaction(async (tx) => {
        // 같은 로그인이나 같은 기기의 요청이 겹쳐도 한 번에 하나씩 처리한다. 그 사이에 로그아웃했으면 적지 않는다.
        const [session] = await tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, sessionId)).for('update');
        if (!session) return false;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${target.endpoint}, 0))`);
        const replaced = await tx.delete(pushSubscriptions)
          .where(or(eq(pushSubscriptions.sessionId, sessionId), eq(pushSubscriptions.endpoint, target.endpoint)))
          .returning({ sessionId: pushSubscriptions.sessionId });
        await tx.insert(pushSubscriptions).values({ sessionId, ...target });
        // 이 로그인이 이미 받고 있었으면 새로 켠 것이 아니다.
        return !replaced.some((row) => row.sessionId === sessionId);
      });
      const today = passedDue(now);
      if (!fresh || !today) return;
      // 오늘 알림 시각이 지난 뒤에 처음 켰으면, 지난 알림을 뒤늦게 보내지 않는다. 이미 받고 있던 사람은 건드리지 않는다.
      // 세션을 잡은 채로 사용자 행을 고치면 비밀번호 재설정(사용자 → 세션 순으로 잡는다)과 서로 기다릴 수 있어, 위의 저장이 끝난 뒤에 한다.
      const others = this.db
        .select({ one: sql`1` }).from(pushSubscriptions)
        .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
        .where(and(eq(sessions.userId, userId), ne(pushSubscriptions.sessionId, sessionId)));
      await this.db.update(users).set({ duePushedOn: today })
        .where(and(eq(users.id, userId), or(isNull(users.duePushedOn), lt(users.duePushedOn, today)), notExists(others)));
    });
  }

  /** 이 로그인의 기기만 지운다. 남의 기기 주소를 넣어도 지워지지 않는다. */
  async unsubscribe(sessionId: string, endpoint: string): Promise<void> {
    await this.quietly(() => this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.sessionId, sessionId), eq(pushSubscriptions.endpoint, endpoint))));
  }

  /** DB 오류에는 요청 값(기기의 주소와 키)이 들어 있어, 그대로 던지면 로그에 남는다. 종류만 남긴 오류로 바꾼다. */
  private async quietly(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      throw new Error(`푸시 알림 기기를 저장하지 못했습니다(${error instanceof Error ? error.name : '알 수 없는 오류'}).`);
    }
  }

  /** 이 로그인의 기기로 시험 알림을 보낸다. 받을 기기가 없으면 false. 보내지 못하면 PushError를 던진다. */
  async test(sessionId: string): Promise<boolean> {
    const [target] = await this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.sessionId, sessionId));
    if (!target) return false;
    await this.deliver([target], { title: '일감 시험 알림', body: '이 기기에서 알림을 받을 수 있습니다.', url: '/settings' }, true);
    return true;
  }

  /**
   * 저장이 끝난 뒤에 부른다. 기다리지 않고 바로 돌아온다.
   * 받는 사람이 내보내졌거나 그 프로젝트를 더는 볼 수 없으면 보내지 않는다.
   */
  notify(userId: string, projectId: string, message: PushMessage): void {
    this.track((async () => {
      const [allowed] = await this.db
        .select({ id: users.id })
        .from(users)
        .innerJoin(projects, eq(projects.id, projectId))
        .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, users.id)))
        .where(and(eq(users.id, userId), isNull(users.deactivatedAt), isNull(projects.archivedAt), sql`(${users.isAdmin} or ${projectMembers.role} is not null or ${projects.isPublic})`));
      if (allowed) await this.toUser(userId, message);
    })());
  }

  /** 오전 9시가 지났고 오늘 아직 처리하지 않은 사람마다, 내일 마감인 자기 업무를 모아 한 번 보낸다. */
  async remindDue(now: Date): Promise<void> {
    const { today, tomorrow, hour } = seoulClock(now);
    if (hour < DUE_HOUR) return;
    const listening = this.db
      .select({ userId: sessions.userId }).from(pushSubscriptions)
      .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId)).where(gt(sessions.expiresAt, now));
    // 보내기 전에 표시한다. 서버를 다시 켜거나 두 번 확인해도 한 번만 보낸다.
    const claimed = await this.db
      .update(users).set({ duePushedOn: today })
      .where(and(isNull(users.deactivatedAt), or(isNull(users.duePushedOn), lt(users.duePushedOn, today)), inArray(users.id, listening)))
      .returning({ id: users.id, isAdmin: users.isAdmin });
    await Promise.all(claimed.map(async (user) => {
      const due = await this.db
        .select({ id: tasks.id, key: taskKey, title: tasks.title })
        .from(tasks)
        .innerJoin(projects, eq(projects.id, tasks.projectId))
        .leftJoin(projectMembers, and(eq(projectMembers.projectId, tasks.projectId), eq(projectMembers.userId, user.id)))
        .where(and(
          eq(tasks.assigneeId, user.id), eq(tasks.dueDate, tomorrow), isNull(tasks.completedAt), isNull(tasks.deletedAt), isNull(projects.archivedAt),
          // 맡은 뒤에 프로젝트에서 빠져 더는 볼 수 없는 업무는 알리지 않는다.
          user.isAdmin ? undefined : sql`(${projectMembers.role} is not null or ${projects.isPublic})`,
        ))
        .orderBy(asc(tasks.createdAt), asc(tasks.id));
      if (!due.length) return;
      const [, month, day] = tomorrow.split('-').map(Number);
      const titles = due.slice(0, DUE_TITLES).map((task) => short(`${task.key} ${task.title}`, 60)).join(', ');
      await this.toUser(user.id, {
        title: `내일(${month}월 ${day}일) 마감인 업무 ${due.length}개`,
        body: due.length > DUE_TITLES ? `${titles} 외 ${due.length - DUE_TITLES}개` : titles,
        url: due.length === 1 ? `/tasks/${due[0]!.id}` : '/',
      });
    }));
  }

  /** 그 사람이 로그인해 둔 기기 모두에 보낸다. */
  private async toUser(userId: string, message: PushMessage): Promise<void> {
    const targets = await this.db
      .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
      .from(pushSubscriptions)
      .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())));
    await this.deliver(targets, message, false);
  }

  /** strict면 보내지 못했을 때 오류를 던지고, 아니면 로그만 남기고 다른 기기에 계속 보낸다. */
  private async deliver(targets: (PushTarget & { id: string })[], message: PushMessage, strict: boolean): Promise<void> {
    if (!targets.length) return;
    const keys = await this.keys();
    const { appUrl } = this.config;
    // 서명에는 https 주소나 메일 주소만 넣을 수 있다.
    const subject = appUrl.protocol === 'https:' ? appUrl.origin : `mailto:ilgam@${appUrl.hostname}`;
    const payload = JSON.stringify({ title: short(message.title, 100), body: short(message.body, BODY_LIMIT), url: message.url } satisfies PushMessage);
    await Promise.all(targets.map(async ({ id, ...target }) => {
      try {
        await this.send(target, payload, keys, subject);
      } catch (error) {
        // 기기에서 알림을 껐거나 구독이 끝났다. 다시 보내지 않게 지운다.
        if (error instanceof PushError && error.gone) await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
        if (strict) throw error;
        this.warn(error);
      }
    }));
  }

  private warn(error: unknown): void {
    // 기기의 주소나 DB 오류의 요청 값이 로그에 남지 않게 종류만 남긴다.
    this.logger.warn(`알림을 보내지 못했습니다: ${error instanceof PushError ? error.message : error instanceof Error ? error.name : '알 수 없는 오류'}`);
  }

  private track(work: Promise<void>): void {
    const done: Promise<void> = work.catch((error: unknown) => this.warn(error)).finally(() => this.pending.delete(done));
    this.pending.add(done);
  }
}
