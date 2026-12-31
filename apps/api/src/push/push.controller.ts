import { type PushKey, pushSubscriptionBody, type PushSubscriptionBody, pushUnsubscribeBody } from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put } from '@nestjs/common';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { ApiError } from '../common/errors.js';
import { ZodPipe } from '../common/pipes.js';
import { PushError } from './push-send.js';
import { PushService } from './push.service.js';

@Controller('push')
export class PushController {
  constructor(@Inject(PushService) private readonly push: PushService) {}

  /** 브라우저가 구독을 만들 때 넣는 서버의 공개 키 */
  @Get('key')
  async key(): Promise<PushKey> {
    return { publicKey: (await this.push.keys()).publicKey };
  }

  /** 이 기기에서 알림을 받는다. */
  @Put('subscription')
  @HttpCode(204)
  async subscribe(@User() user: CurrentUser, @Body(new ZodPipe(pushSubscriptionBody)) body: PushSubscriptionBody): Promise<void> {
    await this.push.subscribe(user.sessionId, user.id, { endpoint: body.endpoint, ...body.keys });
  }

  /** 이 기기에서 알림을 끈다. */
  @Delete('subscription')
  @HttpCode(204)
  async unsubscribe(@User() user: CurrentUser, @Body(new ZodPipe(pushUnsubscribeBody)) body: { endpoint: string }): Promise<void> {
    await this.push.unsubscribe(user.sessionId, body.endpoint);
  }

  /** 이 기기로 시험 알림을 보낸다. */
  @Post('test')
  @HttpCode(204)
  async test(@User() user: CurrentUser): Promise<void> {
    try {
      if (!(await this.push.test(user.sessionId))) throw new ApiError(409, 'CONFLICT', '이 기기는 알림을 받고 있지 않습니다. 알림을 다시 켜세요.');
    } catch (error) {
      if (!(error instanceof PushError)) throw error;
      throw new ApiError(502, 'PUSH_FAILED', error.gone ? '이 기기의 알림이 꺼져 있습니다. 알림을 다시 켜세요.' : `${error.message} 잠시 후 다시 시도하세요.`);
    }
  }
}
