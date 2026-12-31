import type { ApiErrorBody, ErrorCode } from '@ilgam/contract';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import type { Response } from 'express';

export class ApiError extends HttpException {
  constructor(status: number, code: ErrorCode, message: string, fields?: Record<string, string>) {
    super({ code, message, ...(fields && { fields }) } satisfies ApiErrorBody, status);
  }
}

export const notFound = () => new ApiError(404, 'NOT_FOUND', '찾을 수 없습니다.');
export const forbidden = (message = '권한이 없습니다.') => new ApiError(403, 'FORBIDDEN', message);
export const unauthorized = () => new ApiError(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
export const invalid = (fields: Record<string, string>) =>
  new ApiError(400, 'VALIDATION_FAILED', Object.values(fields)[0] ?? '입력값을 확인하세요.', fields);

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const known = this.toApiError(error);
    if (!known) this.log(error);
    const reply = known ?? new ApiError(500, 'INTERNAL', '서버에 문제가 생겼습니다. 잠시 후 다시 시도하세요.');
    res.status(reply.getStatus()).json(reply.getResponse());
  }

  /** DB 오류의 메시지에는 요청 값(파일 내용, 웹훅 주소, 기기 주소 등)이 그대로 들어 있다. 값은 빼고 질의와 원인만 남긴다. */
  private log(error: unknown): void {
    if (error instanceof DrizzleQueryError) {
      const cause = error.cause instanceof Error ? (error.cause.stack ?? error.cause.message) : String(error.cause);
      this.logger.error(`DB 질의 실패: ${error.query}\n${cause}`);
    } else this.logger.error(error instanceof Error ? (error.stack ?? error.message) : error, error instanceof Error ? error.cause : undefined);
  }

  private toApiError(error: unknown): ApiError | undefined {
    if (error instanceof ApiError) return error;
    const status = error instanceof HttpException ? error.getStatus() : (error as { status?: unknown } | null)?.status;
    if (status === 404) return notFound();
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return new ApiError(status, 'VALIDATION_FAILED', '요청 형식이 올바르지 않습니다.');
    }
    return undefined;
  }
}
