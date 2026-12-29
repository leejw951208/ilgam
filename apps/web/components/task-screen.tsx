'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useRef } from 'react';
import { TaskDetail } from './task-detail';

/** 목록 옆에 고른 업무의 상세를 연다. 고른 업무는 주소의 ?task=에 둔다. */
export function TaskScreen({ children }: { children: ReactNode }) {
  const id = useSearchParams().get('task');
  const path = usePathname();
  const router = useRouter();
  const panel = useRef<HTMLElement>(null);
  const close = useCallback(() => {
    router.push(path, { scroll: false });
    document.querySelector<HTMLElement>(`[data-task="${id}"]`)?.focus({ preventScroll: true });
  }, [router, path, id]);

  useEffect(() => {
    if (!id) return;
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // 글을 쓰는 중에 누른 Esc로 창이 닫히지 않게 한다.
      if (e.key === 'Escape' && !(e.target instanceof Element && e.target.matches('input, textarea, select'))) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [id, close]);

  return (
    <>
      <div className={`flex flex-col gap-5 md:gap-0 ${id ? 'xl:mr-[440px]' : ''}`}>{children}</div>
      {id && (
        <aside ref={panel} tabIndex={-1} aria-label="업무 상세" className="fixed inset-0 z-20 overflow-y-auto bg-surface outline-none md:left-auto md:w-[440px] md:border-l md:border-edge md:shadow-[-14px_0_36px_-10px_rgb(37_35_30/0.24)] xl:shadow-none">
          <TaskDetail id={id} onClose={close} />
        </aside>
      )}
    </>
  );
}
