import { type Slack, slackBody } from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { record } from '../common/activity.js';
import { ApiError, invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor } from '../db/db.js';
import { projectSlack } from '../db/schema.js';
import { lockProject, projectAccess } from './access.js';
import { SLACK_SEND, SlackError, type SlackSend } from './slack-send.js';
import { passedDue, plain } from './slack.service.js';

/** 주소를 알면 누구나 채널에 글을 보낼 수 있어 끝 네 글자만 보인다. */
const mask = (url: string) => `https://hooks.slack.com/services/…${url.slice(-4)}`;

/** 프로젝트 관리자가 Slack 웹훅을 연결하고, 바꾸고, 끊고, 시험 삼아 보내 본다. 이력에는 주소를 남기지 않는다. */
@Controller('projects/:projectId/slack')
export class SlackController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(SLACK_SEND) private readonly send: SlackSend) {}

  @Get()
  async get(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string): Promise<Slack> {
    await projectAccess(this.db, user, projectId, 'manage');
    const url = await this.find(this.db, projectId);
    return { webhook: url && mask(url) };
  }

  @Put()
  async save(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(slackBody)) { webhookUrl }: { webhookUrl: string },
  ): Promise<Slack> {
    await this.db.transaction(async (tx) => {
      await lockProject(tx, projectId, 'change');
      await projectAccess(tx, user, projectId, 'manage');
      const before = await this.find(tx, projectId);
      if (before === webhookUrl) return;
      await tx.insert(projectSlack).values({ projectId, webhookUrl, dueSentOn: passedDue() })
        .onConflictDoUpdate({ target: projectSlack.projectId, set: { webhookUrl } })
        // DB 오류에는 저장하려던 주소가 들어 있어, 로그에 남지 않게 바꿔 던진다.
        .catch(() => { throw new Error('Slack 웹훅을 저장하지 못했습니다.'); });
      await record(tx, { action: before ? 'slack.changed' : 'slack.connected', actorId: user.id, projectId });
    });
    return { webhook: mask(webhookUrl) };
  }

  @Delete()
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await lockProject(tx, projectId, 'change');
      await projectAccess(tx, user, projectId, 'manage');
      const { rowCount } = await tx.delete(projectSlack).where(eq(projectSlack.projectId, projectId));
      if (!rowCount) throw notFound();
      await record(tx, { action: 'slack.removed', actorId: user.id, projectId });
    });
  }

  @Post('test')
  @HttpCode(204)
  async test(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string): Promise<void> {
    const { project } = await projectAccess(this.db, user, projectId, 'manage');
    const url = await this.find(this.db, projectId);
    if (!url) throw invalid({ webhookUrl: '먼저 웹훅 주소를 저장하세요.' });
    try {
      await this.send(url, `일감에서 보낸 시험 알림입니다 · ${plain(project.name)}`);
    } catch (error) {
      throw new ApiError(502, 'SLACK_FAILED', error instanceof SlackError && error.status !== null
        ? `Slack이 받지 않았습니다(${error.status}). 웹훅 주소를 확인하세요.`
        : 'Slack에 연결할 수 없습니다. 서버에서 밖으로 나가는 연결을 확인하세요.');
    }
  }

  private async find(db: Executor, projectId: string): Promise<string | null> {
    const [row] = await db.select({ url: projectSlack.webhookUrl }).from(projectSlack).where(eq(projectSlack.projectId, projectId));
    return row?.url ?? null;
  }
}
