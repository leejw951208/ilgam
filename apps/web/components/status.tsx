'use client';

import type { StatusKind, Task } from '@ilgam/contract';
import { ro } from '@/lib/korean';
import { useProject } from '@/lib/queries';
import { pendingPatch, told, useChangeTasks } from './change';
import { StatusMark } from './marks';
import { Choose } from './popover';

interface Status { id: string; name: string; kind: StatusKind }

function useStatus(task: Task) {
  const change = useChangeTasks();
  const { data: project } = useProject(task.canEdit ? task.project.id : undefined);
  const statuses: Status[] = project?.statuses ?? [task.status];
  // 저장하는 동안에도 고른 상태를 바로 보인다.
  const current = statuses.find((status) => status.id === pendingPatch(change)?.statusId) ?? task.status;
  const choose = (id: string) => {
    const next = statuses.find((status) => status.id === id);
    if (next && next.id !== task.status.id && !change.isPending) change.mutate({ tasks: [task], set: { statusId: id }, message: told([task], '상태를', next.name), kind: next.kind });
  };
  return { statuses, current, choose, pending: change.isPending, ready: !!project };
}

/** 지금 상태를 보이는 네모. 누르면 그 자리에서 다른 상태로 바꾼다. */
export function StatusMenu({ task, className = '', size }: { task: Task; className?: string; size?: string }) {
  const { statuses, current, choose, pending } = useStatus(task);
  if (!task.canEdit) return <span role="img" aria-label={`상태 ${current.name}`} className={`grid size-9 shrink-0 place-items-center md:size-[26px] ${className}`}><StatusMark kind={current.kind} className={size} /></span>;
  return (
    <Choose
      label={`${task.title}, 상태 ${current.name}, 바꾸기`} className={`relative z-1 shrink-0 ${className}`} disabled={pending}
      buttonClass="grid size-9 place-items-center rounded-[7px] hover:bg-ink/8 aria-expanded:bg-ink/8 md:size-[26px]"
      button={<StatusMark kind={current.kind} className={size} />} value={current.id} onChoose={choose}
      options={statuses.map((status) => ({ value: status.id, label: <><StatusMark kind={status.kind} />{status.name}</> }))}
    />
  );
}

/** 상태를 나란히 보이는 단추 줄 */
export function StatusSteps({ task }: { task: Task }) {
  const { statuses, current, choose, pending } = useStatus(task);
  return (
    <div role="group" aria-label="상태" className="flex overflow-x-auto rounded-[7px] border border-line-strong">
      {statuses.map((status) => (
        <button
          key={status.id} type="button" aria-pressed={status.id === current.id} disabled={!task.canEdit} aria-disabled={pending || undefined} title={status.name} onClick={() => choose(status.id)}
          className="h-10 min-w-16 flex-1 truncate border-l border-line-strong px-1.5 font-semibold text-muted first:border-l-0 enabled:hover:bg-mist focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-100 aria-pressed:bg-accent aria-pressed:text-white md:h-8"
        >
          {status.name}
        </button>
      ))}
    </div>
  );
}

/** 지금 상태에서 다음에 할 일을 한 번에 하는 버튼 */
export function NextStep({ task }: { task: Task }) {
  const { statuses, current, choose, pending, ready } = useStatus(task);
  if (!task.canEdit || !ready) return null;
  const done = current.kind === 'done';
  const next = done ? statuses[0] : statuses[statuses.findIndex((status) => status.id === current.id) + 1];
  if (!next) return null;
  const label = done ? '다시 열기' : next.kind === 'done' ? '완료하기' : current.kind === 'todo' && next.kind === 'in_progress' ? '시작하기' : `${ro(next.name)} 넘기기`;
  return <button type="button" className={`btn w-full max-md:min-h-[50px] md:min-h-10 md:text-[14px] ${done ? '' : 'btn-main'}`} aria-disabled={pending || undefined} onClick={() => choose(next.id)}><span className="truncate">{label}</span></button>;
}
