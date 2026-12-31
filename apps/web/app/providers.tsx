'use client';

import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { ApiError } from '@/lib/api';
import { forgetPush } from '@/lib/push';

export function Providers({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [client] = useState(() => new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        if (!(error instanceof ApiError)) return;
        if (error.body.code === 'UNAUTHORIZED') {
          void forgetPush().catch(() => {});
          router.replace('/login');
        }
        if (error.body.code === 'PASSWORD_CHANGE_REQUIRED') router.replace('/password');
      },
    }),
    defaultOptions: {
      // 오프라인에서도 요청해야 서비스 워커가 저장본으로 답한다. 기본값이면 조회는 멈추고, 저장은 쌓였다가 연결된 뒤에 나간다.
      mutations: { networkMode: 'always' },
      queries: { networkMode: 'always', staleTime: 10_000, retry: (count, error) => navigator.onLine && count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500) },
    },
  }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
