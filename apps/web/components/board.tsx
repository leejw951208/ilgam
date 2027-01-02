'use client';

import type { ProjectDetail, Task } from '@ilgam/contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useGroup, useMe, useMoveTask } from '@/lib/queries';
import { messageOf, told, useChangeTasks, useUndo } from './change';
import { Avatar, NoFace, TypeMark } from './marks';
import type { TaskGroup } from './project-screen';
import { StatusMenu } from './status';
import { DueText, Extras } from './task-list';
import { openHere, useTaskHref } from './task-screen';
import { useToast } from './toast';
import { ErrorText, MoreButton } from './ui';

interface Drag {
  /** 끄는 중인 업무. 놓는 순간 바로 읽어야 해서 화면 상태와 따로 둔다. */
  task: RefObject<Task | null>;
  /** 끄는 카드. 흐리게 보이려고 화면에도 둔다. */
  lifted: string | null;
  /** 카드를 놓을 자리. beforeId는 그 앞에 놓을 카드이고, null이면 보이는 카드의 맨 아래다. */
  drop: { lane: string; beforeId: string | null } | null;
  setDrop: (next: (current: Drag['drop']) => Drag['drop']) => void;
  start: (task: Task) => void;
  end: () => void;
}
/** 놓을 자리: 어느 카드 앞, 어느 카드 뒤, 또는 칸 맨 아래(beforeId가 null) */
type Place = { beforeId: string | null } | { afterId: string };

interface LanesProps {
  project: ProjectDetail; groups: TaskGroup[]; by: 'status' | 'assignee' | 'bundle'; today: string;
  /** 할 일 칸 맨 위에 놓는 등록 줄 */
  quick: ReactNode;
  /** 개수를 읽었는지. 그 전에는 비어 있는지 알 수 없다. */
  ready: boolean;
  /** 조건에 맞는 업무가 하나도 없을 때의 안내 */
  empty: ReactNode;
}

/** 업무를 상태, 담당자, 묶음별 칸으로 나눠 보인다. 카드를 끌어 놓으면 그 칸의 값으로 바뀐다. */
export function Lanes({ project, groups, by, today, quick, ready, empty }: LanesProps) {
  const toast = useToast();
  const undo = useUndo();
  const opened = useSearchParams().get('task');
  const move = useMoveTask();
  const change = useChangeTasks();
  const dragging = useRef<Task | null>(null);
  const [lifted, setLifted] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drag['drop']>(null);
  const lanes = useRef<HTMLDivElement>(null);

  // 상세를 열면 현황판이 좁아진다. 고른 카드가 가려지지 않게 그 칸까지 옮긴다.
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(() => document.querySelector(`[data-card="${opened}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 60);
    return () => clearTimeout(timer);
  }, [opened]);

  /** 자리를 주지 않으면 옮겨 간 칸의 맨 위에 놓인다. */
  const moveTo = (task: Task, group: TaskGroup, place?: Place) => {
    if (group.drop) {
      const { set, what, to } = group.drop;
      const same = 'assigneeId' in set ? (task.assignee?.id ?? null) === set.assigneeId : (task.bundle?.id ?? null) === set.bundleId;
      if (!same) change.mutate({ tasks: [task], set, message: told([task], what, to) });
      return;
    }
    const status = group.status;
    if (!status) return;
    const changed = task.status.id !== status.id;
    if (!changed && !place) return;
    move.mutate({ id: task.id, from: task.status.id, ...(changed && { statusId: status.id }), ...place }, {
      onSuccess: () => { if (changed) toast(told([task], '상태를', status.name), undo([task], { statusId: status.id }, status.kind)); },
      onError: (error) => toast(messageOf(error, '옮기지 못했습니다.')),
    });
  };
  const drag: Drag = {
    task: dragging, lifted, drop, setDrop,
    // 끌기 시작한 순간에 모양을 바꾸면 끌기가 취소되는 브라우저가 있어 한 박자 늦춘다.
    start: (task) => { dragging.current = task; setTimeout(() => setLifted(task.id)); },
    end: () => { dragging.current = null; setLifted(null); setDrop(null); },
  };
  const busyId = move.isPending ? move.variables.id : change.isPending ? change.variables.tasks[0]!.id : null;

  return (
    <>
      <div ref={lanes} data-list className="relative grid min-h-0 flex-1 auto-cols-[minmax(190px,1fr)] grid-flow-col grid-rows-[minmax(0,1fr)] gap-2 overflow-x-auto overflow-y-hidden bg-band px-3.5 pt-3 pb-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {groups.map((group) => (
          <Lane
            key={group.key} project={project} group={group} today={today} opened={opened} showBundle={by !== 'bundle' && !group.filter.bundleId} ready={ready}
            drag={drag} busyId={busyId} moveTo={moveTo} quick={group.status?.kind === 'todo' ? quick : null}
          />
        ))}
        {empty && <div className="pointer-events-none absolute inset-x-0 top-28 [&_button]:pointer-events-auto">{empty}</div>}
      </div>
      <ScrollBar target={lanes} />
    </>
  );
}

interface LaneProps {
  project: ProjectDetail; group: TaskGroup; today: string; opened: string | null; showBundle: boolean; ready: boolean;
  drag: Drag; busyId: string | null; moveTo: (task: Task, group: TaskGroup, place?: Place) => void; quick: ReactNode;
}

/** 현황판의 한 칸. 상태별로 볼 때는 카드를 놓인 순서대로, 아니면 마감일 순으로 50건씩 읽고 "더 보기"로 이어 읽는다. 완료 칸은 최근에 끝낸 순이다. */
function Lane({ project, group, today, opened, showBundle, ready, drag, busyId, moveTo, quick }: LaneProps) {
  // 담당자나 묶음이 많을 수 있어, 업무가 없는 칸은 읽지 않는다.
  const needed = !!group.status || group.count > 0;
  const query = useGroup(project.id, group.filter, group.status?.id, needed);
  const list = needed ? query.data ?? [] : [];
  // 자리는 상태별로 볼 때만 정한다. 완료 칸은 정하지 않는다.
  const placed = !!group.status && group.status.kind !== 'done';
  const droppable = !!group.status || !!group.drop;
  const over = drag.drop?.lane === group.key;
  const target = placed && over ? drag.drop : null;
  /** 끄는 동안 마우스 위치로 놓을 자리를 정한다. 카드의 위쪽 절반에 있으면 그 카드 앞이다. */
  const onDragOver = (e: DragEvent<HTMLElement>) => {
    const lifted = drag.task.current;
    if (!lifted || !droppable) return;
    e.preventDefault();
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-card]')].filter((card) => card.dataset.card !== lifted.id);
    const below = placed ? cards.find((card) => { const box = card.getBoundingClientRect(); return e.clientY < box.top + box.height / 2; }) : undefined;
    const beforeId = below?.dataset.card ?? null;
    drag.setDrop((current) => (current?.lane === group.key && current.beforeId === beforeId ? current : { lane: group.key, beforeId }));
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const task = drag.task.current;
    const beforeId = target?.beforeId ?? null;
    drag.end();
    if (!task) return;
    // 자리를 정하지 않는 칸이거나, 아직 읽지 못했거나 조건을 바꾸는 중이라 무엇이 있는지 모르면 맨 위에 놓는다.
    if (!placed || !query.data || query.isPlaceholderData) return moveTo(task, group);
    // 제자리에 놓았으면 아무것도 하지 않는다.
    const at = list.findIndex((each) => each.id === task.id);
    if (task.status.id === group.status!.id && at >= 0 && (list[at + 1]?.id ?? null) === beforeId) return;
    if (beforeId !== null) return moveTo(task, group, { beforeId });
    // 보이는 카드의 맨 아래에 놓았다. 아직 읽지 않은 카드가 더 있을 수 있으므로 마지막으로 보이는 카드 바로 뒤에 놓는다.
    const last = list.filter((each) => each.id !== task.id).at(-1);
    moveTo(task, group, last ? { afterId: last.id } : { beforeId: null });
  };
  // 놓일 자리를 카드 한 장만 한 빈칸으로 보인다.
  const slot = <li key="slot" aria-hidden className="grid h-[60px] shrink-0 place-items-center rounded-[7px] border-2 border-dashed border-accent bg-soft text-[12.5px] font-semibold">여기에 놓기</li>;
  const gone = group.name === '빠진 멤버' ? list[0]?.assignee?.name : undefined;
  return (
    <section
      aria-label={group.name} onDragOver={onDragOver} onDrop={onDrop}
      className={`flex min-h-0 min-w-0 flex-col rounded-[9px] ${over ? 'outline-2 outline-offset-1 outline-accent' : ''}`}
    >
      <h2 className="flex shrink-0 items-center gap-2 px-1.5 pt-1 pb-[9px] font-semibold">
        {group.mark}<span className="truncate">{gone ? `${gone} (빠진 멤버)` : group.name}</span><span className="ml-auto text-muted">{group.count}</span>
      </h2>
      <ul className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-px pb-4">
        {quick && <li className="shrink-0">{quick}</li>}
        {list.flatMap((task) => [
          target?.beforeId === task.id ? slot : null,
          <Card
            key={task.id} task={task} today={today} showBundle={showBundle} open={opened === task.id}
            busy={drag.lifted === task.id || busyId === task.id} onDrag={() => drag.start(task)} onDragEnd={drag.end}
          />,
        ])}
        {target?.beforeId === null && slot}
        {query.error ? <li><ErrorText error={query.error} /></li> : null}
        <li className="empty:hidden">{needed && <MoreButton query={query} />}</li>
        {(needed ? query.data && !list.length : ready) && !quick && !over && <li className="px-1.5 py-1 text-muted">없음</li>}
      </ul>
    </section>
  );
}

interface CardProps { task: Task; today: string; showBundle: boolean; open: boolean; busy: boolean; onDrag: () => void; onDragEnd: () => void }

function Card({ task, today, showBundle, open, busy, onDrag, onDragEnd }: CardProps) {
  const href = useTaskHref();
  const { data: me } = useMe();
  const done = task.completedAt !== null;
  const assignee = task.assignee?.name ?? '담당자 없음';
  const face = <>{task.assignee ? <Avatar name={assignee} mine={task.assignee.id === me?.id} className="size-5 text-[11px]" /> : <NoFace className="size-5" />}<span className="sr-only">{assignee}</span></>;
  // 끝난 업무는 카드가 아니라 흐린 줄로 줄인다.
  const shape = done ? 'px-1.5 py-1 hover:bg-rail' : 'border bg-surface px-2.5 py-[9px] hover:border-edge';
  const edge = open ? 'border-accent shadow-[inset_0_0_0_1px_var(--color-accent)]' : done ? '' : 'border-line-strong/70';
  return (
    <li
      data-card={task.id} draggable={task.canEdit} onDragEnd={onDragEnd}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', task.title); onDrag(); }}
      className={`relative shrink-0 rounded-[7px] ${shape} ${edge} ${busy ? 'opacity-40' : ''}`}
    >
      <Link
        href={href(task.id)} scroll={false} data-task={task.id} aria-current={open || undefined} draggable={false} onNavigate={(e) => { e.preventDefault(); openHere(href(task.id)); }}
        className={`block leading-[19px] after:absolute after:inset-0 after:rounded-[7px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-accent ${done ? 'font-medium text-muted' : 'font-semibold'}`}
      >
        {task.title}
      </Link>
      <div className="mt-1 flex min-w-0 items-center gap-2 text-[12.5px] text-muted">
        <StatusMenu task={task} className="-my-1 -mr-1 -ml-1.5" size="size-3.5" />
        <span className="shrink-0">{task.key}</span>
        <DueText task={task} today={today} className="shrink-0 empty:hidden" />
        <span className="ml-auto flex shrink-0 items-center">{face}</span>
      </div>
      {!done && (
        <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-muted">
          <TypeMark name={task.type.name} /><span className="min-w-0 flex-1 truncate">{showBundle && task.bundle ? task.bundle.name : task.type.name}</span><Extras task={task} />
        </div>
      )}
    </li>
  );
}

/** 칸이 화면에 다 들어가지 않을 때 늘 보이는 가로 스크롤 막대 */
function ScrollBar({ target }: { target: RefObject<HTMLDivElement | null> }) {
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const lanes = target.current!;
    const update = () => {
      if (lanes.scrollWidth <= lanes.clientWidth + 1) return setBar(null);
      const track = lanes.clientWidth - 8;
      setBar({ left: 4 + (track * lanes.scrollLeft) / lanes.scrollWidth, width: (track * lanes.clientWidth) / lanes.scrollWidth });
    };
    update();
    lanes.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(lanes);
    return () => { lanes.removeEventListener('scroll', update); observer.disconnect(); };
  }, [target]);
  if (!bar) return null;
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const lanes = target.current!;
    const track = e.currentTarget;
    const ratio = lanes.scrollWidth / (track.clientWidth - 8);
    // 막대 바깥을 누르면 그 자리로 옮긴다.
    if (e.target === track) lanes.scrollLeft += (e.clientX - track.getBoundingClientRect().left - bar.left - bar.width / 2) * ratio;
    const from = e.clientX;
    const start = lanes.scrollLeft;
    track.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => { lanes.scrollLeft = start + (m.clientX - from) * ratio; };
    const stop = () => { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', stop); track.removeEventListener('pointercancel', stop); };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', stop);
    track.addEventListener('pointercancel', stop);
  };
  return (
    <div aria-hidden onPointerDown={drag} className="relative h-[18px] shrink-0 touch-none bg-band">
      <i className="absolute top-1 h-[9px] cursor-grab rounded-full bg-line-strong hover:bg-edge" style={{ left: bar.left, width: bar.width }} />
    </div>
  );
}
