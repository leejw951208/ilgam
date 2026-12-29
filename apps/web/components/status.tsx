'use client';

import type { StatusKind, Task } from '@ilgam/contract';
import type { KeyboardEvent } from 'react';
import { useProject, useUpdateTask } from '@/lib/queries';
import { ErrorText } from './ui';

const FILL: Record<StatusKind, string> = {
  todo: 'bg-todo text-ink',
  in_progress: 'bg-now text-[#2c2503]',
  custom: 'bg-step text-white',
  done: 'bg-done text-white',
};

function useStatus(task: Task) {
  const update = useUpdateTask(task.id);
  const { data: project } = useProject(task.canEdit ? task.project.id : undefined);
  const statuses = project?.statuses ?? [task.status];
  // 저장하는 동안에도 고른 상태를 바로 보인다.
  const current = (update.isPending && statuses.find((s) => s.id === update.variables.statusId)) || task.status;
  return { statuses, current, pending: update.isPending, error: update.error, choose: (statusId: string) => update.mutate({ statusId }) };
}

/** 지금 상태까지 채워진 막대. 다른 칸을 누르면 그 상태로 바뀐다. quiet이면 지금 상태만 이름을 보이고, 나머지는 줄에 마우스를 올리면 보인다. */
export function StatusRail({ task, className = '', quiet = false }: { task: Task; className?: string; quiet?: boolean }) {
  const { statuses, current, pending, error, choose } = useStatus(task);
  const at = statuses.findIndex((s) => s.id === current.id);
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = e.key === 'ArrowRight' ? e.currentTarget.nextElementSibling : e.key === 'ArrowLeft' ? e.currentTarget.previousElementSibling : null;
    if (next instanceof HTMLElement) { e.preventDefault(); next.focus(); }
  };
  return (
    <div className={className}>
      <div role="radiogroup" aria-label={`${task.title} 상태`} className="flex h-7 bg-rail text-sm md:text-[13px]">
        {statuses.map((s, i) => (
          <button
            key={s.id} type="button" role="radio" aria-checked={i === at} tabIndex={i === at ? 0 : -1} disabled={!task.canEdit || pending}
            onClick={() => { if (i !== at) choose(s.id); }} onKeyDown={move}
            className={`min-w-0 flex-1 truncate border-l border-surface pl-2.5 text-left first:border-l-0 disabled:cursor-default disabled:opacity-100 ${i <= at ? FILL[current.kind] : 'text-muted enabled:hover:bg-todo enabled:hover:text-ink'} ${i === at ? 'font-bold' : 'font-medium'}`}
          >
            <span className={quiet && i !== at ? 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100' : ''}>{s.name}</span>
          </button>
        ))}
      </div>
      <ErrorText error={error} />
    </div>
  );
}

/** 좁은 화면에서 막대 대신 쓰는 선택 칸 */
export function StatusSelect({ task, className = '' }: { task: Task; className?: string }) {
  const { statuses, current, pending, error, choose } = useStatus(task);
  const style = `chip border-transparent font-bold ${FILL[current.kind]}`;
  return (
    <div className={className}>
      {task.canEdit ? (
        <select className={style} aria-label={`${task.title} 상태`} disabled={pending} value={current.id} onChange={(e) => choose(e.target.value)}>
          {statuses.map((s) => <option key={s.id} value={s.id} className="bg-surface text-ink">{s.name}</option>)}
        </select>
      ) : <span className={`${style} inline-flex items-center`}>{current.name}</span>}
      <ErrorText error={error} />
    </div>
  );
}
