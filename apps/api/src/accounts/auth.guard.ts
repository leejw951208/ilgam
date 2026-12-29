import { type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ApiError, forbidden, unauthorized } from '../common/errors.js';
import { CONFIG, type Config } from '../config.js';
import { type CurrentUser, SESSION_COOKIE, SessionService } from './sessions.js';

const PUBLIC = 'public';
const BEFORE_PASSWORD_CHANGE = 'before-password-change';
/** 로그인하지 않아도 되는 API */
export const Public = () => SetMetadata(PUBLIC, true);
/** 비밀번호를 바꿔야 하는 계정도 쓸 수 있는 API */
export const BeforePasswordChange = () => SetMetadata(BEFORE_PASSWORD_CHANGE, true);

type AuthRequest = Request & { user?: CurrentUser };

export const User = createParamDecorator((_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<AuthRequest>().user!);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const has = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]);

    if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== this.config.appUrl.origin) {
      throw forbidden('접속 주소가 APP_URL 설정과 다릅니다.');
    }
    if (has(PUBLIC)) return true;

    const token: unknown = req.cookies[SESSION_COOKIE];
    const user = typeof token === 'string' ? await this.sessions.find(token, context.switchToHttp().getResponse<Response>()) : null;
    if (!user) throw unauthorized();
    if (user.mustChangePassword && !has(BEFORE_PASSWORD_CHANGE)) {
      throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 바꾸세요.');
    }
    req.user = user;
    return true;
  }
}
