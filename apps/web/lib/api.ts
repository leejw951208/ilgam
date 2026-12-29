import type { ApiErrorBody } from '@ilgam/contract';

export class ApiError extends Error {
  constructor(readonly status: number, readonly body: Partial<ApiErrorBody>) {
    super(body.message ?? '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.');
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw new ApiError(0, {});
  });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
  return res.status === 204 ? (undefined as T) : res.json();
}

export const fieldError = (error: unknown, field: string) => (error instanceof ApiError ? error.body.fields?.[field] : undefined);
