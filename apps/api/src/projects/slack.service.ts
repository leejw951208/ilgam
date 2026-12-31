import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config.js';
import { DB, type Db } from '../db/db.js';
import { projects, projectSlack, tasks, users } from '../db/schema.js';
import { SLACK_SEND, SlackError, type SlackSend } from './slack-send.js';

const HOUR = 3_600_000;
const DUE_HOUR = 9;
/** 마감 전날 알림에 제목까지 적는 업무 수 */
const DUE_LIMIT = 20;

/** 업무 번호(WEB-12). 프로젝트와 함께 읽을 때 쓴다. */
export const taskKey = sql<string>`${projects.key} || '-' || ${tasks.number}`;

/** Slack 문법으로 읽히지 않게 바꾼다. 제목에 적은 <!channel>이 채널 전체를 부르는 일을 막는다. */
export const plain = (value: string) => value.replace(/\s+/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** 한국 시간의 날짜, 다음 날, 시. 한국은 서머타임이 없어 늘 9시간 빠르다. */
export function seoulClock(now: Date): { today: string; tomorrow: string; hour: number } {
  const local = new Date(now.getTime() + 9 * HOUR);
  const day = (at: Date) => at.toISOString().slice(0, 10);
  return { today: day(local), tomorrow: day(new Date(local.getTime() + 24 * HOUR)), hour: local.getUTCHours() };
}

/** 오늘의 마감 전날 알림 시각이 지났으면 오늘 날짜. 연결하기 전에 지난 알림을 뒤늦게 보내지 않는 데 쓴다. */
export const passedDue = (now = new Date()) => {
  const { today, hour } = seoulClock(now);
  return hour >= DUE_HOUR ? today : null;
};

/** 연결한 Slack 채널로 알림을 보낸다. 보내지 못해도 업무 저장에는 영향이 없다. */
@Injectable()
export class SlackService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Slack');
  private readonly pending = new Set<Promise<void>>();
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(SLACK_SEND) private readonly send: SlackSend,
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

  link(task: { id: string; key: string; title: string }): string {
    return `<${new URL(`/tasks/${task.id}`, this.config.appUrl).href}|${task.key} ${plain(task.title)}>`;
  }

  /** 저장이 끝난 뒤에 부른다. 기다리지 않고 바로 돌아온다. text는 프로젝트 이름을 받아 보낼 글을 만든다. */
  notify(projectId: string, text: (project: string) => string): void {
    this.track((async () => {
      const [row] = await this.db
        .select({ url: projectSlack.webhookUrl, name: projects.name })
        .from(projectSlack).innerJoin(projects, eq(projects.id, projectSlack.projectId))
        // 보관한 프로젝트의 일은 알리지 않는다.
        .where(and(eq(projectSlack.projectId, projectId), isNull(projects.archivedAt)));
      if (row) await this.send(row.url, text(plain(row.name)));
    })());
  }

  /** 오전 9시가 지났고 오늘 아직 처리하지 않은 프로젝트마다, 내일 마감인 업무를 모아 한 번 보낸다. */
  async remindDue(now: Date): Promise<void> {
    const { today, tomorrow, hour } = seoulClock(now);
    if (hour < DUE_HOUR) return;
    // 보내기 전에 표시한다. 서버를 다시 켜거나 두 번 확인해도 한 번만 보낸다.
    const claimed = await this.db
      .update(projectSlack).set({ dueSentOn: today })
      // 보관한 프로젝트는 건드리지 않는다. 같은 날 되돌리면 그때 보낸다.
      .where(and(or(isNull(projectSlack.dueSentOn), lt(projectSlack.dueSentOn, today)), inArray(projectSlack.projectId, this.db.select({ id: projects.id }).from(projects).where(isNull(projects.archivedAt)))))
      .returning({ projectId: projectSlack.projectId });
    await Promise.all(claimed.map(async ({ projectId }) => {
      const due = await this.db
        .select({ id: tasks.id, key: taskKey, title: tasks.title, assignee: users.name })
        .from(tasks).innerJoin(projects, eq(projects.id, tasks.projectId)).leftJoin(users, eq(users.id, tasks.assigneeId))
        .where(and(eq(tasks.projectId, projectId), eq(tasks.dueDate, tomorrow), isNull(tasks.completedAt), isNull(tasks.deletedAt)))
        .orderBy(asc(tasks.createdAt), asc(tasks.id));
      if (!due.length) return;
      const [, month, day] = tomorrow.split('-').map(Number);
      const lines = due.slice(0, DUE_LIMIT).map((task) => `• ${this.link(task)} · ${task.assignee ? plain(task.assignee) : '담당자 없음'}`);
      if (due.length > DUE_LIMIT) lines.push(`외 ${due.length - DUE_LIMIT}개`);
      this.notify(projectId, (project) => [`내일(${month}월 ${day}일) 마감인 업무 ${due.length}개 · ${project}`, ...lines].join('\n'));
    }));
  }

  private track(work: Promise<void>): void {
    const done: Promise<void> = work
      // DB 오류에는 요청 값이 들어 있을 수 있어 종류만 남긴다.
      .catch((error: unknown) => this.logger.warn(`알림을 보내지 못했습니다: ${error instanceof SlackError ? error.message : error instanceof Error ? error.name : '알 수 없는 오류'}`))
      .finally(() => this.pending.delete(done));
    this.pending.add(done);
  }
}
