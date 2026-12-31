'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, Suspense, useEffect } from 'react';
import { OfflineSupport } from '@/components/offline';
import { Sidebar } from '@/components/sidebar';
import { ToastProvider } from '@/components/toast';
import { ErrorText } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { syncPush } from '@/lib/push';
import { useMe } from '@/lib/queries';

const TABS = [
  { href: '/', label: '내 업무', match: (path: string) => path === '/' },
  { href: '/projects', label: '프로젝트', match: (path: string) => path.startsWith('/projects') },
  { href: '/search', label: '검색', match: (path: string) => path.startsWith('/search') },
  { href: '/settings', label: '설정', match: (path: string) => path.startsWith('/settings') },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { data: me, error } = useMe();
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (me?.mustChangePassword) router.replace('/password');
  }, [me, router]);

  // 이 기기에서 켜 둔 알림을 지금 로그인에 맞춘다.
  const userId = me && !me.mustChangePassword ? me.id : undefined;
  useEffect(() => {
    if (userId) void syncPush(userId).catch(() => {});
  }, [userId]);

  if (!me || me.mustChangePassword) {
    return <main className="p-6 text-center text-muted">{error && !(error instanceof ApiError && error.status === 401) ? <ErrorText error={error} /> : '불러오는 중…'}</main>;
  }
  // 업무 목록은 넓게, 글과 입력 칸이 있는 화면은 읽기 좋은 너비로 둔다.
  const board = /^\/projects\/[^/]+$/.test(path);
  const width = board ? 'md:pt-0 md:pb-0' : path === '/' || path === '/search' ? 'max-w-[1536px] md:pt-0 md:pb-12' : 'max-w-3xl md:pt-[22px] md:pb-12';
  return (
    <div className="md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      <Suspense><Sidebar me={me} /></Suspense>
      <nav aria-label="주 메뉴" className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        {TABS.map((tab) => {
          const active = tab.match(path);
          return (
            <Link key={tab.href} href={tab.href} aria-current={active ? 'page' : undefined} className={`flex min-h-13 flex-1 items-center justify-center ${active ? 'font-bold text-ink shadow-[inset_0_3px_0] shadow-done' : 'text-muted'}`}>
              {tab.label}
            </Link>
          );
        })}
      </nav>
      <ToastProvider>
      <main className={`flex w-full flex-col gap-5 px-4 pt-5 pb-24 md:px-7 ${width}`}>
        <OfflineSupport />
        <Suspense>{children}</Suspense>
      </main>
      </ToastProvider>
    </div>
  );
}
