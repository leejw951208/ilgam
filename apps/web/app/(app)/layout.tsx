'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, Suspense, useEffect } from 'react';
import { Icon, type IconName } from '@/components/marks';
import { NewTaskProvider, useNewTask } from '@/components/new-task';
import { OfflineSupport } from '@/components/offline';
import { Sidebar } from '@/components/sidebar';
import { ToastProvider } from '@/components/toast';
import { ErrorText } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { syncPush } from '@/lib/push';
import { useMe, useProjects } from '@/lib/queries';

/** 목록과 상세를 나란히 두고 화면을 가득 채우는 곳 */
const WORK = /^\/(search|projects\/[^/]+)?$/;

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
  // 글과 입력 칸이 있는 화면은 읽기 좋은 너비로 둔다.
  const work = WORK.test(path);
  return (
    <ToastProvider>
      <Suspense>
        <NewTaskProvider>
          <div className="md:grid md:grid-cols-[204px_minmax(0,1fr)] trio:grid-cols-[224px_minmax(0,1fr)]">
            <Sidebar me={me} />
            <main className={`flex w-full min-w-0 flex-col pb-[calc(84px+env(safe-area-inset-bottom))] ${work ? 'md:h-dvh md:pb-0' : 'max-w-3xl gap-5 px-4 pt-[max(20px,env(safe-area-inset-top))] md:px-7 md:pt-[22px] md:pb-12'}`}>
              <OfflineSupport />
              {children}
            </main>
          </div>
          <Tabs path={path} projectId={me.lastProjectId} />
        </NewTaskProvider>
      </Suspense>
    </ToastProvider>
  );
}

/** 휴대폰의 아래 탭. 가운데에서 새 업무를 적는다. */
function Tabs({ path, projectId }: { path: string; projectId: string | null }) {
  const newTask = useNewTask();
  const { data: projects } = useProjects();
  // 마지막에 쓴 프로젝트를 바로 연다. 다른 프로젝트로는 그 화면의 제목을 눌러 바꾼다.
  const project = projects?.find((each) => each.id === projectId) ?? projects?.[0];
  const tab = (href: string, label: string, icon: IconName, active: boolean) => (
    <Link href={href} aria-current={active ? 'page' : undefined} className="grid min-h-11 place-items-center gap-px rounded-md py-1 text-xs aria-[current]:font-semibold aria-[current]:text-ground-on-ink">
      <Icon name={icon} className="size-[22px]" />{label}
    </Link>
  );
  return (
    <nav aria-label="주 메뉴" className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 items-center border-t border-ground-line bg-ground px-2 pt-1.5 pb-[max(10px,env(safe-area-inset-bottom))] text-nav-muted md:hidden">
      {tab('/', '내 업무', 'tray', path === '/')}
      {tab(project ? `/projects/${project.id}` : '/projects', '프로젝트', 'board', path.startsWith('/projects'))}
      <button type="button" aria-label="새 업무" className="grid h-11 w-[50px] place-items-center justify-self-center rounded-[9px] bg-accent text-white" onClick={newTask}><Icon name="plus" className="size-6" /></button>
      {tab('/search', '검색', 'search', path === '/search')}
      {tab('/settings', '설정', 'user', path === '/settings')}
    </nav>
  );
}
