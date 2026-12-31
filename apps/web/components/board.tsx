'use client';

import type { BoardSummary, Bundle, ProjectDetail, StatusKind, Task } from '@ilgam/contract';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { daysLeft, formatDate, seoulDate } from '@/lib/dates';
import { isComposingEnter } from '@/lib/ime';
import { ro } from '@/lib/korean';
import { api } from '@/lib/api';
import { type BoardFilter, useBoardSummary, useBundles, useColumn, useCreateTask, useMe, useMoveTask, useSave } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Avatar, Icon, StatusMark, TypeLabel, TypeMark } from './marks';
import { Popover } from './popover';
import { ProjectSettingsLink } from './project-tools';
import { useTaskHref } from './task-screen';
import { useToast } from './toast';
import { ErrorText, Field, MoreButton } from './ui';

const HEAD: Record<StatusKind, string> = { todo: 'bg-todo', in_progress: 'bg-now text-[#2c2503]', custom: 'bg-step text-white', done: 'bg-done text-white' };
const LANE: Record<StatusKind, string> = { todo: 'bg-[#f7f7f6]', in_progress: 'bg-[#fcf7e4]', custom: 'bg-[#ebebe7]', done: 'bg-[#dcdcd6]' };
const MENU_ITEM = 'flex min-h-[34px] w-full items-center gap-[9px] rounded px-2.5 text-left font-medium whitespace-nowrap hover:bg-now-soft';
const NOBODY = '담당자 없음';

/** undefined는 전체, null은 담당자 없음 */
type Who = string | null | undefined;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Drag {
  /** 끄는 중인 업무. 놓는 순간 바로 읽어야 해서 화면 상태와 따로 둔다. */
  task: RefObject<Task | null>;
  /** 끄는 카드. 흐리게 보이려고 화면에도 둔다. */
  lifted: string | null;
  /** 카드를 놓을 자리. beforeId는 그 앞에 놓을 카드이고, null이면 보이는 카드의 맨 아래다. */
  drop: { statusId: string; beforeId: string | null } | null;
  setDrop: (next: (current: Drag['drop']) => Drag['drop']) => void;
  start: (task: Task) => void;
  end: () => void;
}
/** 놓을 자리: 어느 카드 앞, 어느 카드 뒤, 또는 칸 맨 아래(beforeId가 null) */
type Place = { beforeId: string | null } | { afterId: string };

export function Board({ project }: { project: ProjectDetail }) {
  const { data: me } = useMe();
  const today = useToday();
  const toast = useToast();
  const params = useSearchParams();
  const opened = params.get('task');
  // 묶음은 왼쪽 메뉴에서 고르고 주소의 ?bundle=에 둔다. none은 묶음 없음이다.
  const bundleKey = params.get('bundle');
  const router = useRouter();
  const path = usePathname();
  const { data: bundles } = useBundles(project.id);
  const bundle = bundles?.items.find((b) => b.id === bundleKey);
  const bundleName = bundleKey === 'none' ? '묶음 없음' : bundle?.name;
  // 삭제된 묶음을 가리키는 주소로 들어오면 전체 업무로 돌린다.
  const missing = !!bundleKey && bundleKey !== 'none' && !!bundles && !bundle;
  useEffect(() => { if (missing) router.replace(path, { scroll: false }); }, [missing, router, path]);
  const move = useMoveTask();
  const [who, setWho] = useState<Who>(undefined);
  const [types, setTypes] = useState<string[]>([]);
  // 업무가 많아도 되도록 거르기와 세기는 서버가 하고, 카드는 칸마다 나눠 읽는다.
  const filter = useMemo<BoardFilter>(
    () => ({ bundleId: bundleKey ?? undefined, assigneeId: who === undefined ? undefined : who ?? 'none', typeIds: types }),
    [bundleKey, who, types],
  );
  const summary = useBoardSummary(project.id, filter);
  const total = summary.data?.columns.reduce((sum, column) => sum + column.count, 0) ?? 0;
  const dragging = useRef<Task | null>(null);
  const [lifted, setLifted] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drag['drop']>(null);
  const [root, width] = useWidth();
  const lanes = useRef<HTMLDivElement>(null);

  // 상세를 열면 현황판이 좁아진다. 고른 카드가 가려지지 않게 그 칸까지 옮긴다.
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(() => document.querySelector(`[data-card="${opened}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 60);
    return () => clearTimeout(timer);
  }, [opened]);

  const active = !!bundleKey || who !== undefined || types.length > 0;
  const leaveBundle = () => router.push(path, { scroll: false });
  const clear = () => { setWho(undefined); setTypes([]); if (bundleKey) leaveBundle(); };
  // 고른 순서가 아니라 프로젝트에 정해진 순서로 둔다.
  const toggleType = (id: string) => setTypes(project.types.filter((t) => (t.id === id) !== types.includes(t.id)).map((t) => t.id));
  const whoName = who === null ? NOBODY : project.members.find((m) => m.id === who)?.name;

  /** 자리를 주지 않으면 옮겨 간 칸의 맨 위에 놓인다. */
  const moveTo = (task: Task, statusId: string, place?: Place) => {
    const status = project.statuses.find((s) => s.id === statusId);
    const changed = task.status.id !== statusId;
    if (!status || (!changed && !place)) return;
    move.mutate({ id: task.id, from: task.status.id, ...(changed && { statusId }), ...place }, {
      onSuccess: () => { if (changed) toast(`‘${task.title}’ 상태를 ${ro(status.name)} 바꿨습니다`); },
      onError: (error) => toast(error instanceof Error ? error.message : '옮기지 못했습니다.'),
    });
  };
  const drag: Drag = {
    task: dragging, lifted, drop, setDrop,
    // 끌기 시작한 순간에 모양을 바꾸면 끌기가 취소되는 브라우저가 있어 한 박자 늦춘다.
    start: (task) => { dragging.current = task; setTimeout(() => setLifted(task.id)); },
    end: () => { dragging.current = null; setLifted(null); setDrop(null); },
  };

  return (
    <div ref={root} className="-mx-7 flex h-dvh flex-col">
      <header className="flex shrink-0 items-center justify-between gap-6 px-7 pt-[18px] pb-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="title truncate">{bundleName ? <><span className="font-medium text-muted">{project.name}</span><Icon name="right" className="mx-1.5 inline size-4 text-edge" />{bundleName}</> : project.name}</h1>
          {bundle && project.canEdit && <BundleEditor key={bundle.id} projectId={project.id} bundle={bundle} onDeleted={leaveBundle} />}
          <div className="self-center"><ProjectSettingsLink project={project} /></div>
        </div>
        <Kinds project={project} counts={summary.data?.types ?? []} chosen={types} toggle={toggleType} clear={() => setTypes([])} direct={width < 720 ? 2 : width < 1460 ? 4 : 6} />
      </header>
      <People project={project} meId={me?.id} rows={summary.data?.people ?? []} who={who} choose={(next) => setWho(next === who ? undefined : next)} room={width - 56} />
      <div className="flex h-11 shrink-0 items-center gap-1.5 overflow-hidden px-7 whitespace-nowrap text-muted">
        {active ? (
          <>
            <span className="mr-1.5 font-semibold text-ink">업무 {total}개</span>
            {bundleName && <Chip label={bundleName} remove={leaveBundle} />}
            {who !== undefined && <Chip label={whoName ?? ''} remove={() => setWho(undefined)} />}
            {project.types.filter((t) => types.includes(t.id)).map((t) => <Chip key={t.id} label={t.name} mark={<TypeMark name={t.name} />} remove={() => toggleType(t.id)} />)}
            <button type="button" className="h-7 rounded-[5px] px-2 font-semibold text-ink underline underline-offset-[3px] hover:bg-mist" onClick={clear}>모두 지우기</button>
          </>
        ) : summary.data && `업무 ${total}개를 모두 보고 있습니다`}
        <ErrorText error={summary.error} />
      </div>
      <div ref={lanes} className="relative grid min-h-0 flex-1 auto-cols-[minmax(238px,1fr)] grid-flow-col grid-rows-[minmax(0,1fr)] overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {project.statuses.map((status, index) => (
          <Lane
            key={status.id} project={project} status={status} first={index === 0} filter={filter} today={today} opened={opened} showBundle={!bundleKey}
            count={summary.data?.columns.find((column) => column.statusId === status.id)?.count ?? 0} anyShown={total > 0}
            drag={drag} busyId={move.isPending ? move.variables.id : null} moveTo={moveTo}
            quick={status.kind === 'todo' && project.canEdit ? <QuickCard project={project} who={who} whoName={whoName} typeId={types[0]} bundle={bundle} active={active} /> : null}
          />
        ))}
        {active && summary.data && !total && (
          <div className="pointer-events-none absolute inset-x-0 top-40 flex flex-col items-center px-6 text-center">
            <h3 className="text-lg font-bold tracking-[-0.02em]">조건에 맞는 업무가 없습니다</h3>
            <p className="mt-1.5 text-[#4e4c47]">조건을 빼거나, 할 일 칸에 제목을 적어 이 조건으로 등록하세요.</p>
            <button type="button" className="btn pointer-events-auto mt-4" onClick={clear}>모두 지우기</button>
          </div>
        )}
      </div>
      <ScrollBar target={lanes} />
    </div>
  );
}

interface LaneProps {
  project: ProjectDetail; status: ProjectDetail['statuses'][number]; first: boolean; filter: BoardFilter; today: string; opened: string | null; showBundle: boolean;
  /** 이 칸의 업무 수. 아직 읽지 않은 카드도 센 수다. */
  count: number;
  /** 다른 칸에라도 보이는 업무가 있는지. 없으면 화면 가운데에 안내가 따로 나온다. */
  anyShown: boolean;
  drag: Drag; busyId: string | null; moveTo: (task: Task, statusId: string, place?: Place) => void; quick: React.ReactNode;
}

/** 현황판의 한 칸. 카드를 놓인 순서대로 50건씩 읽고, 아래의 "더 보기"로 이어 읽는다. 완료 칸은 최근에 끝낸 순이다. */
function Lane({ project, status, first, filter, today, opened, showBundle, count, anyShown, drag, busyId, moveTo, quick }: LaneProps) {
  const query = useColumn(project.id, status.id, filter);
  const list = query.data ?? [];
  // 완료 칸은 자리를 정하지 않는다.
  const placed = status.kind !== 'done';
  const target = placed && drag.drop?.statusId === status.id ? drag.drop : null;
  const pad = first ? 'pl-7' : '';
  /** 끄는 동안 마우스 위치로 놓을 자리를 정한다. 카드의 위쪽 절반에 있으면 그 카드 앞이다. */
  const onDragOver = (e: React.DragEvent<HTMLElement>) => {
    const lifted = drag.task.current;
    if (!lifted) return;
    e.preventDefault();
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-card]')].filter((card) => card.dataset.card !== lifted.id);
    const below = placed ? cards.find((card) => { const box = card.getBoundingClientRect(); return e.clientY < box.top + box.height / 2; }) : undefined;
    const beforeId = below?.dataset.card ?? null;
    drag.setDrop((current) => (current?.statusId === status.id && current.beforeId === beforeId ? current : { statusId: status.id, beforeId }));
  };
  const onDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    const task = drag.task.current;
    const beforeId = target?.beforeId ?? null;
    drag.end();
    if (!task) return;
    // 완료 칸은 자리를 정하지 않는다. 아직 읽지 못했거나 조건을 바꾸는 중인 칸은 무엇이 있는지 모르므로 맨 위에 놓는다.
    if (!placed || !query.data || query.isPlaceholderData) return moveTo(task, status.id);
    // 제자리에 놓았으면 아무것도 하지 않는다.
    const at = list.findIndex((each) => each.id === task.id);
    if (task.status.id === status.id && at >= 0 && (list[at + 1]?.id ?? null) === beforeId) return;
    if (beforeId !== null) return moveTo(task, status.id, { beforeId });
    // 보이는 카드의 맨 아래에 놓았다. 아직 읽지 않은 카드가 더 있을 수 있으므로 마지막으로 보이는 카드 바로 뒤에 놓는다.
    const last = list.filter((each) => each.id !== task.id).at(-1);
    moveTo(task, status.id, last ? { afterId: last.id } : { beforeId: null });
  };
  // 놓일 자리를 카드 한 장만 한 빈칸으로 보인다.
  const slot = <li key="slot" aria-hidden className="grid h-[72px] shrink-0 place-items-center rounded border-2 border-dashed border-accent bg-now-soft text-[13px] font-semibold text-ink">여기에 놓기</li>;
  return (
    <section
      aria-label={status.name} onDragOver={onDragOver} onDrop={onDrop}
      className={`flex min-h-0 min-w-0 flex-col ${LANE[status.kind]} ${drag.drop?.statusId === status.id ? 'shadow-[inset_0_0_0_3px_var(--color-accent)]' : ''}`}
    >
      <h2 className={`flex h-10 shrink-0 items-center justify-between px-4 text-[15px] font-bold tracking-[-0.015em] ${pad} ${HEAD[status.kind]}`}>
        {status.name}<span className="font-semibold">{count}</span>
      </h2>
      <ul className={`flex flex-1 flex-col gap-[7px] overflow-y-auto px-3 pt-3 pb-6 ${pad}`}>
        {quick}
        {list.flatMap((task) => [
          target?.beforeId === task.id ? slot : null,
          <Card
            key={task.id} task={task} project={project} today={today} showBundle={showBundle} open={opened === task.id}
            busy={drag.lifted === task.id || busyId === task.id} moveTo={moveTo} onDrag={() => drag.start(task)} onDragEnd={drag.end}
          />,
        ])}
        {target?.beforeId === null && slot}
        {query.error ? <li><ErrorText error={query.error} /></li> : null}
        <li className="empty:hidden"><MoreButton query={query} /></li>
        {query.data && !list.length && !quick && anyShown && <li className="px-0.5 py-2 text-muted">이 상태인 업무가 없습니다.</li>}
      </ul>
    </section>
  );
}

const Chip = ({ label, mark, remove }: { label: string; mark?: React.ReactNode; remove: () => void }) => (
  <button type="button" aria-label={`${label} 조건 빼기`} className="inline-flex h-7 items-center gap-1.5 rounded-[5px] bg-now-soft pr-1.5 pl-2.5 font-semibold text-ink hover:bg-[#f5e39c]" onClick={remove}>
    {mark}{label}<Icon name="close" className="size-3" />
  </button>
);

/** 묶음의 이름과 설명을 고치거나 묶음을 삭제한다. */
function BundleEditor({ projectId, bundle, onDeleted }: { projectId: string; bundle: Bundle; onDeleted: () => void }) {
  const [name, setName] = useState(bundle.name);
  const [description, setDescription] = useState(bundle.description);
  const url = `/projects/${projectId}/bundles/${bundle.id}`;
  const save = useSave((body: { name: string; description: string }) => api<Bundle>(url, 'PATCH', body), 'tasks');
  const client = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<unknown>();
  // 묶음이 사라지면 이 메뉴도 함께 사라지므로, 알림과 화면 이동을 먼저 하고 목록을 새로 읽는다.
  const remove = async () => {
    setRemoving(true);
    try {
      await api<void>(url, 'DELETE');
      toast('묶음을 삭제했습니다');
      onDeleted();
      void client.invalidateQueries({ queryKey: ['tasks'] });
      void client.invalidateQueries({ queryKey: ['activities'] });
    } catch (error) {
      setRemoveError(error);
      setRemoving(false);
    }
  };
  return (
    <Popover
      label={`${bundle.name} 묶음 고치기`} menuClass="w-80 p-3.5" className="shrink-0 self-center"
      buttonClass="grid size-[30px] place-items-center rounded-[5px] text-muted hover:bg-mist hover:text-ink"
      button={<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className="size-[18px]"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></svg>}
    >
      {(close) => (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => { e.preventDefault(); save.mutate({ name, description }, { onSuccess: () => { close(); toast('묶음을 고쳤습니다'); } }); }}
        >
          <Field label="묶음 이름" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
          <div>
            <label htmlFor="bundle-description" className="mb-1 block text-sm font-medium">설명</label>
            <textarea id="bundle-description" className="field" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <ErrorText error={save.error ?? removeError} />
          <div className="flex items-center justify-between">
            <button className="btn btn-main" disabled={save.isPending || !name.trim()}>저장</button>
            <button
              type="button" className="btn-text" disabled={removing}
              onClick={() => { if (confirm(`‘${bundle.name}’ 묶음을 삭제할까요? 속한 업무는 남고 묶음 없음이 됩니다.`)) void remove(); }}
            >
              묶음 삭제
            </button>
          </div>
        </form>
      )}
    </Popover>
  );
}

interface KindsProps {
  project: ProjectDetail; counts: BoardSummary['types']; chosen: string[]; toggle: (id: string) => void; clear: () => void; direct: number;
}

/** 많이 쓰는 유형 몇 개만 꺼내 두고 나머지는 접는다. 고른 유형은 접혀 있어도 꺼낸다. */
function Kinds({ project, counts, chosen, toggle, clear, direct }: KindsProps) {
  const of = (id: string) => counts.find((row) => row.typeId === id);
  // 많이 쓰는 순서는 거르지 않은 수로 정해, 조건을 바꿔도 자리가 바뀌지 않게 한다.
  const ranked = [...project.types].sort((a, b) => (of(b.id)?.total ?? 0) - (of(a.id)?.total ?? 0));
  const top = ranked.length <= direct + 1 ? ranked : ranked.slice(0, direct);
  const visible = [...top, ...ranked.filter((t) => !top.includes(t) && chosen.includes(t.id))];
  const folded = ranked.length - visible.length;
  const kind = 'flex h-[34px] items-center gap-1.5 rounded-[5px] px-2.5 font-medium text-muted hover:bg-mist hover:text-ink aria-pressed:bg-ink aria-pressed:font-semibold aria-pressed:text-white';
  return (
    <div role="group" aria-label="유형으로 거르기" className="flex shrink-0 items-center gap-0.5 whitespace-nowrap">
      <span aria-hidden className="mr-2 text-quiet">유형</span>
      <button type="button" aria-pressed={!chosen.length} className={kind} onClick={clear}>전체</button>
      {visible.map((t) => <button key={t.id} type="button" aria-pressed={chosen.includes(t.id)} className={kind} onClick={() => toggle(t.id)}><TypeMark name={t.name} />{t.name}</button>)}
      {folded > 0 && (
        <Popover
          align="right" className="ml-1.5" menuClass="w-[340px] p-3"
          buttonClass="flex h-[34px] items-center gap-1.5 rounded-[5px] border border-[#c4c2be] px-2.5 font-medium hover:border-accent hover:bg-now-soft aria-expanded:border-accent aria-expanded:bg-now-soft"
          button={<>더 보기 {folded}<Icon name="down" className="size-3.5" /></>}
        >
          {() => (
            <>
              <p className="px-2 font-bold">모든 유형</p>
              <p className="px-2 pb-2 text-[13px] text-muted">많이 쓰는 순서입니다. 여러 개를 고를 수 있습니다.</p>
              <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                {ranked.map((t) => {
                  const on = chosen.includes(t.id);
                  return (
                    <button key={t.id} type="button" role="menuitemcheckbox" aria-checked={on} className={`${MENU_ITEM} aria-checked:font-bold`} onClick={() => toggle(t.id)}>
                      <span className={`grid size-4 shrink-0 place-items-center rounded-[3px] border-[1.5px] text-white ${on ? 'border-accent bg-accent' : 'border-edge'}`}>{on && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-3.5"><path d="m3.5 8.5 3 3 6-7" /></svg>}</span>
                      <TypeLabel name={t.name} /><span className="ml-auto pl-3 font-normal text-muted">{of(t.id)?.count ?? 0}</span>
                    </button>
                  );
                })}
              </div>
              {chosen.length > 0 && <button type="button" role="menuitem" className={`${MENU_ITEM} mt-1.5 border-t border-line font-semibold`} onClick={clear}>선택 모두 지우기</button>}
            </>
          )}
        </Popover>
      )}
    </div>
  );
}

interface PeopleProps { project: ProjectDetail; meId?: string; rows: BoardSummary['people']; who: Who; choose: (who: Who) => void; room: number }

/** 담당자별로 일이 어디에 몰려 있는지 보이고, 누르면 그 사람 업무만 남긴다. 나를 먼저, 그다음은 남은 업무가 많은 사람부터 둔다. */
function People({ project, meId, rows, who, choose, room }: PeopleProps) {
  const [find, setFind] = useState('');
  /** id가 undefined면 모든 사람을 합친 수 */
  const count = (id: Who, statusId: string) => rows.reduce((sum, row) => (row.statusId === statusId && (id === undefined || row.assigneeId === id) ? sum + row.count : sum), 0);
  const countsOf = (id: Who) => project.statuses.map((status) => ({ ...status, n: count(id, status.id) }));
  const sum = (counts: { n: number }[]) => counts.reduce((total, each) => total + each.n, 0);
  const left = (id: string) => sum(countsOf(id).filter((status) => status.kind !== 'done'));
  const ranked = [...project.members].sort((a, b) => Number(b.id === meId) - Number(a.id === meId) || left(b.id) - left(a.id));
  // 전체(136)와 담당자 없음(114) 자리를 빼고 한 사람에 114씩 준다. 모자라면 "더 보기"(116)로 접는다.
  const space = room - 136 - 114;
  const fits = ranked.length * 114 <= space ? ranked.length : Math.max(1, Math.floor((space - 116) / 114));
  const visible = ranked.slice(0, fits);
  const chosen = ranked.find((m) => m.id === who);
  if (chosen && !visible.includes(chosen)) visible[visible.length - 1] = chosen;
  const person = (id: Who, name: string) => {
    const counts = countsOf(id);
    const total = sum(counts);
    const pressed = who === id;
    return (
      <button
        key={id === undefined ? 'all' : id ?? 'none'} type="button" aria-pressed={pressed} onClick={() => choose(id)}
        aria-label={`${name}, 업무 ${total}개, ${counts.map((c) => `${c.name} ${c.n}`).join(', ')}`}
        className={`relative min-w-0 pt-1 pb-3.5 text-left after:absolute after:right-2.5 after:bottom-0 after:left-0 after:h-[3px] hover:after:bg-[#c4c2be] ${pressed ? 'after:bg-accent hover:after:bg-accent' : ''}`}
      >
        <span className="flex h-6 items-center gap-1.5 whitespace-nowrap">
          {id !== undefined && (id === null ? <span className="size-[22px] shrink-0 rounded-full border border-dashed border-edge" /> : <Avatar name={name} mine={id === meId} />)}
          <b className={`truncate text-[15px] tracking-[-0.015em] ${pressed ? 'font-extrabold' : 'font-semibold'}`}>{name}</b>
          <span className="text-muted">{total}</span>
        </span>
        <span className="mt-2 flex h-4 items-center gap-[3px] text-[13px] text-muted">
          {!total ? '없음' : id === undefined || total > 6
            ? counts.filter((c) => id === undefined || c.n).map((c) => <span key={c.id} title={c.name} className="mr-1.5 flex items-center gap-1"><StatusMark kind={c.kind} className="size-3.5" />{c.n}</span>)
            // 업무가 적으면 한 건을 한 칸으로, 완료에 가까운 것부터 놓는다.
            : counts.toReversed().flatMap((c) => Array.from({ length: c.n }, (_, i) => <StatusMark key={c.id + i} kind={c.kind} className="size-3.5" />))}
        </span>
      </button>
    );
  };
  return (
    <div role="group" aria-label="담당자로 거르기" className="grid shrink-0 auto-cols-[minmax(114px,212px)] grid-flow-col grid-cols-[minmax(136px,212px)] border-b border-[#c4c2be] px-7">
      {person(undefined, '담당자 전체')}
      {visible.map((m) => person(m.id, m.name))}
      {person(null, NOBODY)}
      {ranked.length > visible.length && (
        <Popover
          align="right" className="self-start pt-1" menuClass="max-h-[60dvh] w-60 overflow-y-auto"
          buttonClass="flex h-8 items-center gap-1.5 rounded-[5px] border border-[#c4c2be] px-2.5 font-medium whitespace-nowrap hover:border-accent hover:bg-now-soft aria-expanded:border-accent aria-expanded:bg-now-soft"
          button={<>더 보기 {ranked.length - visible.length}<Icon name="down" className="size-3.5" /></>}
        >
          {(close) => {
            const hits = ranked.filter((m) => m.name.includes(find.trim()));
            return (
              <>
                <input autoFocus aria-label="이름으로 찾기" placeholder="이름으로 찾기" autoComplete="off" className="mb-[5px] h-9 w-full rounded border border-edge px-2.5" value={find} onChange={(e) => setFind(e.target.value)} />
                {hits.map((m) => (
                  <button key={m.id} type="button" role="menuitemradio" aria-checked={who === m.id} className={`${MENU_ITEM} aria-checked:font-bold`} onClick={() => { close(); setFind(''); choose(m.id); }}>
                    <Avatar name={m.name} mine={m.id === meId} />{m.name}<span className="ml-auto pl-3 font-normal text-muted">{sum(countsOf(m.id))}</span>
                  </button>
                ))}
                {!hits.length && <p className="px-2.5 py-2 text-muted">찾는 이름이 없습니다</p>}
              </>
            );
          }}
        </Popover>
      )}
    </div>
  );
}

interface QuickProps { project: ProjectDetail; who: Who; whoName?: string; typeId?: string; bundle?: Bundle; active: boolean }

/** 제목만 적어 할 일 칸에 등록한다. 고른 묶음, 담당자, 유형을 이어받는다. */
function QuickCard({ project, who, whoName, typeId, bundle, active }: QuickProps) {
  const { data: me } = useMe();
  const create = useCreateTask();
  const [title, setTitle] = useState('');
  const sending = useRef(false);
  const mine = project.members.some((m) => m.id === me?.id);
  const type = project.types.find((t) => t.id === typeId) ?? project.types.find((t) => t.kind === 'other');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current || !title.trim()) return;
    sending.current = true;
    try {
      await create.mutateAsync({ title, projectId: project.id, ...(typeId && { typeId }), ...(bundle && { bundleId: bundle.id }), ...(who !== undefined && { assigneeId: who }) });
      // 응답을 기다리는 동안 다음 업무를 적기 시작했으면 지우지 않는다.
      setTitle((current) => (current === title ? '' : current));
    } catch {
      // 오류는 create.error로 보여 준다.
    } finally {
      sending.current = false;
    }
  };
  return (
    <li>
      <form onSubmit={submit} className="flex h-10 items-center gap-2 rounded-[5px] border border-dashed border-edge px-3 hover:bg-surface focus-within:border-solid focus-within:border-accent focus-within:bg-surface">
        <Icon name="plus" />
        <input
          aria-label="새 업무 제목" placeholder="제목을 적고 Enter" maxLength={200} className="h-full min-w-0 flex-1 text-[15px] outline-none placeholder:text-quiet"
          value={title} onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault(); }}
        />
      </form>
      {active && <p className="px-0.5 pt-[5px] text-[13px] text-muted">{ro([bundle?.name, whoName ?? (mine ? me!.name : NOBODY), type?.name].filter(Boolean).join(', '))} 등록됩니다</p>}
      <ErrorText error={create.error} />
    </li>
  );
}

interface CardProps {
  task: Task; project: ProjectDetail; today: string; showBundle: boolean; open: boolean; busy: boolean;
  moveTo: (task: Task, statusId: string) => void; onDrag: (id: string) => void; onDragEnd: () => void;
}

function Card({ task, project, today, showBundle, open, busy, moveTo, onDrag, onDragEnd }: CardProps) {
  const href = useTaskHref();
  const done = task.completedAt !== null;
  const late = !done && task.dueDate !== null && task.dueDate < today;
  const left = task.dueDate ? daysLeft(task.dueDate, today) : '';
  const due = !task.dueDate ? '마감일 없음' : late ? left : left === '오늘' || left === '내일' ? `${left}까지` : formatDate(task.dueDate, today);
  const assignee = task.assignee?.name ?? NOBODY;
  const drag = {
    'data-card': task.id, draggable: task.canEdit, onDragEnd,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', task.title); onDrag(task.id); },
  };
  const title = (style: string) => (
    <Link
      href={href(task.id)} scroll={false} data-task={task.id} draggable={false}
      className={`min-w-0 text-[15px] leading-[21px] tracking-[-0.015em] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 ${style}`}
    >
      {task.title}
    </Link>
  );
  const status = (align: 'left' | 'right', style: string) => (task.canEdit ? (
    <Popover
      align={align} label={`${task.title}, 상태 ${task.status.name}, 바꾸기`} className="z-1 shrink-0"
      buttonClass={`grid size-[26px] place-items-center rounded-[5px] hover:bg-line ${style}`} button={<StatusMark kind={task.status.kind} />}
    >
      {(close) => project.statuses.map((s) => (
        <button key={s.id} type="button" role="menuitemradio" aria-checked={s.id === task.status.id} className={`${MENU_ITEM} aria-checked:font-bold`} onClick={() => { close(); moveTo(task, s.id); }}>
          <StatusMark kind={s.kind} />{s.name}
        </button>
      ))}
    </Popover>
  ) : <span className={`grid size-[26px] shrink-0 place-items-center ${style}`}><StatusMark kind={task.status.kind} /></span>);

  // 끝난 업무는 카드가 아니라 줄로 줄인다.
  if (done) {
    return (
      <li {...drag} className={`relative grid shrink-0 grid-cols-[26px_minmax(0,1fr)] gap-x-1 border-b border-[#b9b7b2] pt-1.5 pr-1.5 pb-[9px] ${open ? 'bg-surface' : 'hover:bg-[#d2cfca]'} ${busy ? 'opacity-50' : ''}`}>
        {status('left', '-mt-0.5')}
        {title('font-medium')}
        <p className="col-start-2 mt-0.5 flex justify-between gap-2 text-[#4e4c47]"><span><span className="tabular-nums">{task.key}</span> · {formatDate(seoulDate(new Date(task.completedAt!)), today)} 완료</span><span className="truncate">{assignee}</span></p>
      </li>
    );
  }
  return (
    <li {...drag} className={`relative shrink-0 rounded border bg-surface px-3 py-[9px] ${open ? 'border-accent shadow-[inset_0_0_0_1px_var(--color-accent)]' : 'border-[#c4c2be] hover:border-accent'} ${busy ? 'opacity-40' : ''}`}>
      <div className="flex items-start justify-between gap-1.5">{title('font-semibold')}{status('right', '-mt-[3px] -mr-[5px]')}</div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-muted"><span className="tabular-nums">{task.key}</span><TypeLabel name={task.type.name} />{showBundle && task.bundle && <span className="truncate">{task.bundle.name}</span>}{(task.commentCount > 0 || task.fileCount > 0) && <span className="ml-auto flex shrink-0 gap-2">{task.commentCount > 0 && <span>댓글 {task.commentCount}</span>}{task.fileCount > 0 && <span>파일 {task.fileCount}</span>}</span>}</div>
      <div className="mt-[7px] flex items-center justify-between gap-2 whitespace-nowrap text-muted">
        <span className={`flex items-center gap-[5px] ${late ? 'font-bold text-late' : task.dueDate === today ? 'font-bold text-ink' : ''}`}>{late && <Icon name="flag" />}{due}</span>
        <span className="flex min-w-0 items-center gap-1.5">
          {task.assignee ? <Avatar name={assignee} /> : <span className="size-[22px] shrink-0 rounded-full border border-dashed border-edge" />}
          <span className="truncate">{assignee}</span>
        </span>
      </div>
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
    <div aria-hidden onPointerDown={drag} className="relative h-[18px] shrink-0 touch-none border-t border-[#c4c2be] bg-mist">
      <i className="absolute top-1 h-[9px] cursor-grab rounded-[5px] bg-edge hover:bg-muted" style={{ left: bar.left, width: bar.width }} />
    </div>
  );
}
