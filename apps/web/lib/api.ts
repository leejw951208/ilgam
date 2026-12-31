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

/** 파일 내용을 본문에 그대로 실어 올린다. path에 이름을 적는다. */
export async function upload<T>(path: string, file: Blob): Promise<T> {
  if (!navigator.onLine) throw new ApiError(0, { message: '오프라인에서는 올릴 수 없습니다. 연결된 뒤 다시 시도하세요.' });
  // 파일 종류를 그대로 보내면 JSON 파일을 서버가 요청 값으로 읽어 버린다.
  const res = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file }).catch(() => {
    setOffline(true);
    throw new ApiError(0, {});
  });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => (res.status === 413 ? { message: '파일이 너무 큽니다.' } : {})));
  return res.json();
}

export const fieldError = (error: unknown, field: string) => (error instanceof ApiError ? error.body.fields?.[field] : undefined);
