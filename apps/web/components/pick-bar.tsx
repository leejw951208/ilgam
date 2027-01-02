'use client';

import type { ProjectDetail, StatusKind, Task } from '@ilgam/contract';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { useProjectDetails } from '@/lib/queries';
import { type Patch, told, useChangeTasks } from './change';
import { DatePick } from './date-field';
import { Avatar, Icon, NoFace, StatusMark } from './marks';
import { Choose } from './popover';
import { usePicks } from './task-screen';

const BUTTON = 'flex h-9 items-center gap-1 rounded-[7px] px-2.5 font-semibold whitespace-nowrap hover:bg-white/17 focus-visible:outline-white aria-expanded:bg-white/17 aria-disabled:opacity-60';
const NOBODY = 'none';

/** 프로젝트가 달라도 같은 상태로 보는 기준. 기본 상태는 종류로, 추가한 상태는 이름으로 맞춘다. */
const sameStatus = (status: { kind: StatusKind; name: string }) => (status.kind === 'custom' ? `custom ${status.name}` : status.kind);

/** 고른 업무가 여러 프로젝트에 걸쳐 있으면 모두에 있는 상태와 멤버만 고를 수 있다. */
function common(projects: ProjectDetail[]) {
  const [first, ...rest] = projects;
  return {
    statuses: first?.statuses.filter((status) => rest.every((p) => p.statuses.some((each) => sameStatus(each) === sameStatus(status)))) ?? [],
    members: first?.members.filter((member) => rest.every((p) => p.members.some((each) => each.id === member.id))) ?? [],
  };
}

/** 고른 업무를 한 번에 바꾸는 막대 */
export function PickBar() {
  const { picked, clear } = usePicks();
  const tasks = [...picked.values()];
  const projects = useProjectDetails([...new Set(tasks.map((task) => task.project.id))]);
  const { statuses, members } = common(projects ?? []);
  const change = useChangeTasks();
  const busy = change.isPending || !projects;
  const apply = (set: Patch | ((task: Task) => Patch), message: string, kind?: StatusKind) =>
    change.mutate({ tasks, set, message, kind }, {
      onSuccess: clear,
      // 고른 뒤에 지워졌거나 볼 수 없게 된 업무가 섞여 있다. 다시 고르게 비운다.
      onError: (error) => { if (error instanceof ApiError && error.status === 404) clear(); },
    });
  const toStatus = (key: string) => {
    const status = statuses.find((each) => sameStatus(each) === key)!;
    const idIn = new Map(projects!.map((p) => [p.id, p.statuses.find((each) => sameStatus(each) === key)!.id]));
    apply((task) => ({ statusId: idIn.get(task.project.id)! }), told(tasks, '상태를', status.name), status.kind);
  };
  const toPerson = (id: string) =>
    apply({ assigneeId: id === NOBODY ? null : id }, told(tasks, '담당자를', members.find((m) => m.id === id)?.name ?? null));
  const label = (text: string): ReactNode => <>{text}<Icon name="down" /></>;
  return (
    <div role="group" aria-label="고른 업무 한 번에 바꾸기" className="flex h-14 shrink-0 items-center gap-0.5 overflow-x-auto bg-ink px-2.5 text-white">
      <b aria-live="polite" className="px-2.5 font-semibold whitespace-nowrap">{tasks.length}개 고름</b>
      <Choose
        button={label('상태')} buttonClass={BUTTON} disabled={busy} onChoose={toStatus}
        options={statuses.map((status) => ({ value: sameStatus(status), label: <><StatusMark kind={status.kind} />{status.name}</> }))}
      />
      <Choose
        button={label('담당자')} buttonClass={BUTTON} disabled={busy} onChoose={toPerson}
        options={[...members.map((m) => ({ value: m.id, label: <><Avatar name={m.name} />{m.name}</> })), { value: NOBODY, label: <><NoFace />담당자 없음</> }]}
      />
      <DatePick
        value="" label="마감일" quick removable disabled={busy} button={label('마감일')} buttonClass={BUTTON}
        onChange={(date) => apply({ dueDate: date || null }, told(tasks, '마감일을', date ? formatDate(date) : null))}
      />
      <button type="button" className={`${BUTTON} ml-auto`} onClick={clear}>취소</button>
    </div>
  );
}
