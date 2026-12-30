import type { ApiErrorBody } from '@ilgam/contract';
import { setOffline } from './offline';

export class ApiError extends Error {
  constructor(readonly status: number, readonly body: Partial<ApiErrorBody>) {
    super(body.message ?? '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.');
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (method !== 'GET' && !navigator.onLine) throw new ApiError(0, { message: '오프라인에서는 저장할 수 없습니다. 연결된 뒤 다시 시도하세요.' });
  const res = await fetch(`/api${path}`, {
    method,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => {
    setOffline(true);
    throw new ApiError(0, method === 'GET' && navigator.serviceWorker?.controller ? { message: '오프라인이라 볼 수 없습니다. 열어 본 적이 있는 내용만 볼 수 있습니다.' } : {});
  });
  // 서비스 워커가 저장본으로 답했으면 서버에 닿지 않은 것이다.
  setOffline(res.headers.has('x-ilgam-saved'));
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
  return res.status === 204 ? (undefined as T) : res.json();
}

export const fieldError = (error: unknown, field: string) => (error instanceof ApiError ? error.body.fields?.[field] : undefined);
