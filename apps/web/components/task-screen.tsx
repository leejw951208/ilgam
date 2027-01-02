'use client';

import { type Task, TASKS_PER_CHANGE } from '@ilgam/contract';
import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isFloating, isTyping } from '@/lib/keys';
import { PickBar } from './pick-bar';
import { TaskDetail } from './task-detail';
import { useToast } from './toast';

/** 업무를 고르거나(id) 닫은(null) 주소. 주소에 둔 다른 조건(묶음, 검색 조건)은 그대로 둔다. */
export function useTaskHref(): (id: string | null) => string {
  const path = usePathname();
  const params = useSearchParams();
  return (id) => {
    const next = new URLSearchParams(params);
    if (id) next.set('task', id);
    else next.delete('task');
    const query = next.toString();
    return query ? `${path}?${query}` : path;
  };
}

/** 같은 화면에서 업무만 바꾼다. 서버에 화면을 다시 묻지 않아 바로 열리고, 연결이 끊겨도 쓰던 글이 남는다. */
export const openHere = (url: string) => window.history.pushState(null, '', url);

interface Picks {
  picked: ReadonlyMap<string, Task>;
  toggle: (task: Task) => void;
  /** 목록에 보이는 줄이 자기 업무를 알린다. 돌려준 함수로 사라졌음을 알린다. */
  show: (task: Task) => () => void;
  clear: () => void;
}
const PicksContext = createContext<Picks>({ picked: new Map(), toggle: () => {}, show: () => () => {}, clear: () => {} });
/** 한 번에 바꿀 수 있는 업무인지. 완료한 업무는 함께 바꾸면 완료일이 지워질 수 있어 고르지 않는다. */
export const canPick = (task: Task) => task.canEdit && !task.completedAt;
/** 한 번에 바꾸려고 고른 업무들 */
export const usePicks = () => useContext(PicksContext);

function usePicked(scope: string): Picks {
  const toast = useToast();
  const [state, setState] = useState<{ scope: string; picked: ReadonlyMap<string, Task> }>({ scope, picked: new Map() });
  const shown = useRef(new Set<{ task: Task }>());
  const waiting = useRef(false);
  // 고른 업무를 지금 보이는 줄에 맞춘다. 완료하거나 넘겨서 목록에서 빠진 업무는 고른 것에서 빼고, 바뀐 업무는 새 내용으로 바꿔 되돌리기가 옛 값으로 가지 않게 한다.
  // 줄이 다른 무리로 옮겨 갈 때는 사라졌다가 바로 다시 나타나므로, 한꺼번에 그려진 뒤에 한 번만 맞춘다.
  const show = useCallback((task: Task) => {
    const sync = () => {
      if (waiting.current) return;
      waiting.current = true;
      queueMicrotask(() => {
        waiting.current = false;
        setState((current) => {
          if (!current.picked.size) return current;
          const latest = new Map<string, Task>();
          for (const row of shown.current) {
            const other = latest.get(row.task.id);
            if (current.picked.has(row.task.id) && (!other || other.updatedAt < row.task.updatedAt)) latest.set(row.task.id, row.task);
          }
          const next = [...current.picked.keys()].flatMap((id) => { const found = latest.get(id); return found && canPick(found) ? [[id, found] as const] : []; });
          const same = next.length === current.picked.size && next.every(([id, found]) => current.picked.get(id) === found);
          return same ? current : { ...current, picked: new Map(next) };
        });
      });
    };
    const row = { task };
    shown.current.add(row);
    sync();
    return () => { shown.current.delete(row); sync(); };
  }, []);
  // 다른 목록으로 가면 고른 것을 비운다. 보이지 않는 업무가 함께 바뀌지 않게 한다.
  const picked = useMemo(() => (state.scope === scope ? state.picked : new Map<string, Task>()), [state, scope]);
  return useMemo(() => {
    const put = (next: ReadonlyMap<string, Task>) => setState({ scope, picked: next });
    return {
      picked,
      toggle: (task) => {
        const next = new Map(picked);
        if (!next.delete(task.id)) {
          if (next.size >= TASKS_PER_CHANGE) return toast(`한 번에 ${TASKS_PER_CHANGE}개까지 고를 수 있습니다.`);
          next.set(task.id, task);
        }
        put(next);
      },
      show,
      clear: () => put(new Map()),
    };
  }, [picked, scope, toast, show]);
}

/** 화면에 보이는 업무들. 목록은 위에서부터, 현황판은 왼쪽 칸부터 차례로 준다. */
const rowsOf = () => [...document.querySelectorAll<HTMLElement>('[data-list] [data-task]')];
const THREE_PANES = '(min-width: 73.8125rem)';

interface Props {
  /** PC에서 목록 위에 놓는 한 줄. 업무를 고르면 한 번에 바꾸는 막대로 바뀐다. */
  header: ReactNode;
  /** 고른 업무가 없을 때 셋째 칸을 비우고 목록을 넓게 쓸지 */
  roomy?: boolean;
  /** 이 값이 바뀌면 고른 업무를 비운다. */
  scope?: string;
  children: ReactNode;
}

/** 목록과 상세를 나란히 둔다. 고른 업무는 주소의 ?task=에 둔다. */
export function TaskScreen({ header, roomy = false, scope = '', children }: Props) {
  const id = useSearchParams().get('task');
  const path = usePathname();
  const panel = useRef<HTMLElement>(null);
  const byArrow = useRef(false);
  /** 마지막으로 보던 줄의 순번. 그 업무가 완료되어 목록에서 빠져도 그 자리에서 이어 간다. */
  const place = useRef(0);
  const href = useTaskHref();
  const closed = href(null);
  const picks = usePicked(`${path} ${scope}`);
  const close = useCallback(() => {
    openHere(closed);
    document.querySelector<HTMLElement>(`[data-task="${id}"]`)?.focus({ preventScroll: true });
  }, [closed, id]);

  useEffect(() => {
    // 상세가 목록을 가리는 폭에서는 상세로 초점을 옮긴다. 나란히 보일 때는 목록에 남겨 이어서 훑게 한다.
    if (id && !byArrow.current && !window.matchMedia(THREE_PANES).matches) panel.current?.focus({ preventScroll: true });
    byArrow.current = false;
  }, [id]);

  useEffect(() => { place.current = 0; }, [path, scope]);
  useEffect(() => {
    const at = id ? rowsOf().findIndex((row) => row.dataset.task === id) : -1;
    if (at >= 0) place.current = at;
  }, [id]);

  const latest = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    latest.current = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || isFloating()) return;
      if (e.key === 'Escape') {
        if (picks.picked.size) picks.clear();
        else if (id) close();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      // 상세 안에서는 화살표로 글을 넘긴다.
      if (panel.current?.contains(e.target as Node)) return;
      const rows = rowsOf();
      if (!rows.length) return;
      e.preventDefault();
      const opened = rows.findIndex((row) => row.dataset.task === id);
      const at = opened >= 0 ? opened : rows.indexOf(document.activeElement as HTMLElement);
      const down = e.key === 'ArrowDown';
      // 보던 줄이 없어졌으면 그 자리로 올라온 줄이 다음 줄이다.
      const to = at >= 0 ? at + (down ? 1 : -1) : place.current - (down ? 0 : 1);
      place.current = Math.max(0, Math.min(rows.length - 1, to));
      const next = rows[place.current]!;
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (next.dataset.task === id) return;
      byArrow.current = true;
      // 차례로 훑은 업무가 뒤로 가기에 모두 쌓이지 않게, 이미 열려 있으면 주소만 바꾼다.
      window.history[id ? 'replaceState' : 'pushState'](null, '', href(next.dataset.task!));
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => latest.current(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <PicksContext value={picks}>
      <div className={`md:grid md:min-h-0 md:flex-1 md:grid-rows-[minmax(0,1fr)] ${id || !roomy ? 'trio:grid-cols-[minmax(0,1fr)_388px]' : ''}`}>
        <div
          className="flex min-h-0 min-w-0 flex-col"
          // 열지 않고 줄 안의 단추만 누른 때에도 그 줄에서 이어 가게 한다.
          onFocus={(e) => {
            const row = e.target.closest('li')?.querySelector<HTMLElement>('[data-task]');
            const at = row ? rowsOf().indexOf(row) : -1;
            if (at >= 0) place.current = at;
          }}
        >
          {picks.picked.size > 0 ? <PickBar /> : header}
          {children}
        </div>
        {id ? (
          <aside
            ref={panel} tabIndex={-1} data-detail aria-label="업무 상세"
            className="fixed inset-0 z-20 flex flex-col bg-surface outline-none md:left-auto md:w-[388px] md:shadow-[-12px_0_36px_rgb(23_32_48/0.18)] trio:static trio:z-auto trio:min-h-0 trio:w-auto trio:border-l trio:border-line trio:shadow-none"
          >
            <TaskDetail id={id} onClose={close} />
          </aside>
        ) : !roomy && (
          <aside aria-label="업무 상세" className="hidden place-content-center gap-2.5 border-l border-line px-6 text-center text-muted trio:grid">
            <p>업무를 고르면 여기에 보입니다.</p>
            <p><Key>↑</Key> <Key>↓</Key> 로 옮겨 다니고 <Key>N</Key> 으로 등록합니다.</p>
          </aside>
        )}
      </div>
    </PicksContext>
  );
}

const Key = ({ children }: { children: ReactNode }) => <kbd className="rounded border border-line-strong px-1.5 py-0.5 font-sans text-xs font-semibold text-ink">{children}</kbd>;

/** 목록 위의 한 줄. 휴대폰에서는 제목과 종만 크게 보인다. */
export const TopBar = ({ children }: { children: ReactNode }) => (
  <header className="flex shrink-0 items-center gap-2 pt-[max(8px,env(safe-area-inset-top))] pr-2 pb-1 pl-[18px] md:h-14 md:border-b md:border-line md:py-0 md:pr-3.5 md:pl-5">{children}</header>
);
