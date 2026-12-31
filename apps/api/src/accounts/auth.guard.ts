import { type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ApiError, forbidden, unauthorized } from '../common/errors.js';
import { CONFIG, type Config } from '../config.js';
import { type CurrentUser, SESSION_COOKIE, SessionService } from './sessions.js';
import { TOKEN_PREFIX, TokenService } from './token.service.js';

const PUBLIC = 'public';
const BEFORE_PASSWORD_CHANGE = 'before-password-change';
/** 로그인하지 않아도 되는 API */
export const Public = () => SetMetadata(PUBLIC, true);
const TOKEN_ALLOWED = 'token-allowed';
/**
 * 개인 토큰으로도 부를 수 있는 API. 붙이지 않은 API는 브라우저로 로그인했을 때만 쓴다.
 * 토큰이 새더라도 삭제, 설정, 계정 관리는 할 수 없게 하려고 하나씩 골라 붙인다.
 */
export const TokenAllowed = () => SetMetadata(TOKEN_ALLOWED, true);
/** 비밀번호를 바꿔야 하는 계정도 쓸 수 있는 API */
export const BeforePasswordChange = () => SetMetadata(BEFORE_PASSWORD_CHANGE, true);

type AuthRequest = Request & { user?: CurrentUser };

export const User = createParamDecorator((_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<AuthRequest>().user!);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const has = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]);

    // 개인 토큰으로 온 요청. 브라우저는 이 헤더를 저절로 붙이지 않으므로 Origin은 보지 않는다.
    // 앞단의 프록시가 다른 용도로 Authorization을 붙이는 경우가 있어, 일감의 토큰 모양일 때만 토큰으로 본다.
    const bearer = new RegExp(`^Bearer (${TOKEN_PREFIX}[A-Za-z0-9_-]{20,100})$`).exec(req.headers.authorization ?? '')?.[1];
    // 로그인 없이 부르는 API는 토큰과 상관이 없다. 헤더가 붙어 있어도 아래의 Origin 확인을 그대로 받는다.
    if (bearer && !has(PUBLIC)) {
      const owner = await this.tokens.find(bearer);
      if (!owner) throw unauthorized();
      if (!has(TOKEN_ALLOWED)) throw forbidden('개인 토큰으로는 쓸 수 없는 기능입니다. 브라우저에서 하세요.');
      if (owner.mustChangePassword) throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 바꾸세요.');
      req.user = owner;
      return true;
    }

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
