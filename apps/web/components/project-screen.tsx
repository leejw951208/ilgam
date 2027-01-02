'use client';

import type { BoardSummary, ProjectDetail } from '@ilgam/contract';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ro } from '@/lib/korean';
import { type BoardFilter, useAllBundles, useBoardSummary, useBundles, useGroup, useMe, useProjects } from '@/lib/queries';
import { useStored } from '@/lib/use-stored';
import { useToday } from '@/lib/use-today';
import { useWide } from '@/lib/use-wide';
import { Lanes } from './board';
import type { Patch } from './change';
import { Avatar, Icon, NoFace, StatusMark, TypeMark } from './marks';
import { Choose, Popover } from './popover';
import { BundleEditor, NewsBell, ProjectSettingsLink } from './project-tools';
import { QuickAdd } from './quick-add';
import { Empty, Group, ListArea, TaskRow } from './task-list';
import { TaskScreen, TopBar } from './task-screen';
import { ErrorText, Loadable, MoreButton } from './ui';

const NOBODY = '담당자 없음';
const NO_BUNDLE = '묶음 없음';
const BY = [['status', '상태별로 보기'], ['assignee', '담당자별로 보기'], ['bundle', '묶음별로 보기']] as const;
type By = (typeof BY)[number][0];

/** undefined는 전체, null은 담당자 없음 */
type Who = string | null | undefined;

/** 묶어 보는 업무 한 무리 */
export interface TaskGroup {
  key: string;
  name: string;
  mark?: ReactNode;
  filter: BoardFilter;
  /** 이 무리의 업무 수. 아직 읽지 않은 업무도 센 수다. 담당자별과 묶음별에서는 남은 업무만 센다. */
  count: number;
  /** 상태별로 볼 때의 상태 */
  status?: ProjectDetail['statuses'][number];
  /** 카드를 여기에 놓으면 바뀌는 값과 알리는 글. 놓을 수 없으면 없다. */
  drop?: { set: Patch; what: string; to: string | null };
}

const total = (rows: { count: number }[]) => rows.reduce((sum, row) => sum + row.count, 0);

export function ProjectScreen({ project }: { project: ProjectDetail }) {
  const wide = useWide();
  const today = useToday();
  const { data: me } = useMe();
  const router = useRouter();
  const path = usePathname();
  // 묶음은 왼쪽 메뉴나 제목에서 고르고 주소의 ?bundle=에 둔다. none은 묶음 없음이다.
  const bundleKey = useSearchParams().get('bundle');
  const { data: bundles } = useBundles(project.id);
  const bundle = bundles?.items.find((each) => each.id === bundleKey);
  // 삭제된 묶음을 가리키는 주소로 들어오면 전체 업무로 돌린다.
  const missing = !!bundleKey && bundleKey !== 'none' && !!bundles && !bundle;
  useEffect(() => { if (missing) router.replace(path, { scroll: false }); }, [missing, router, path]);

  const [by, setBy] = useStored<By>('ilgam.project.group', ['status', 'assignee', 'bundle']);
  const [view, setView] = useStored<'list' | 'board'>('ilgam.project.view', ['list', 'board']);
  const [who, setWho] = useState<Who>(undefined);
  const [types, setTypes] = useState<string[]>([]);
  const filter = useMemo<BoardFilter>(
    () => ({ bundleId: bundleKey ?? undefined, assigneeId: who === undefined ? undefined : who ?? 'none', typeIds: types }),
    [bundleKey, who, types],
  );
  // 업무가 많아도 되도록 거르기와 세기는 서버가 하고, 업무는 무리마다 나눠 읽는다.
  const summary = useBoardSummary(project.id, filter);
  const doneId = project.statuses.find((status) => status.kind === 'done')!.id;
  const left = <Row extends { statusId: string; count: number }>(rows: Row[] | undefined, match: (row: Row) => boolean) => total((rows ?? []).filter((row) => row.statusId !== doneId && match(row)));
  const people = useMemo(() => rankPeople(project, summary.data?.people ?? [], doneId, me?.id), [project, summary.data, doneId, me?.id]);
  const whoName = who === undefined ? undefined : who === null ? NOBODY : project.members.find((member) => member.id === who)?.name;

  const byStatus: TaskGroup[] = project.statuses.map((status) => ({
    key: status.id, name: status.name, status, mark: <StatusMark kind={status.kind} />, filter, count: total((summary.data?.columns ?? []).filter((row) => row.statusId === status.id)),
  }));
  const byAssignee = (): TaskGroup[] => {
    const rows = summary.data?.people;
    const countOf = (id: string | null) => left(rows, (row) => row.assigneeId === id);
    // 프로젝트에서 빠졌지만 맡은 업무가 남은 사람
    const gone = [...new Set((rows ?? []).map((row) => row.assigneeId))].filter((id): id is string => id !== null && !project.members.some((member) => member.id === id));
    return [
      ...people.map(({ id, name }): TaskGroup => ({ key: id, name, mark: <Avatar name={name} mine={id === me?.id} />, filter: { ...filter, assigneeId: id }, count: countOf(id), drop: { set: { assigneeId: id }, what: '담당자를', to: name } })),
      ...gone.map((id): TaskGroup => ({ key: id, name: '빠진 멤버', mark: <NoFace />, filter: { ...filter, assigneeId: id }, count: countOf(id) })),
      { key: 'none', name: NOBODY, mark: <NoFace />, filter: { ...filter, assigneeId: 'none' }, count: countOf(null), drop: { set: { assigneeId: null }, what: '담당자를', to: null } } satisfies TaskGroup,
    ].filter((group) => who === undefined || group.key === (who ?? 'none'));
  };
  const byBundle = (): TaskGroup[] => [
    ...(bundles?.items ?? []).map((each): TaskGroup => ({
      key: each.id, name: each.name, filter: { ...filter, bundleId: each.id }, count: left(summary.data?.bundles, (row) => row.bundleId === each.id), drop: { set: { bundleId: each.id }, what: '묶음을', to: each.name },
    })),
    { key: 'none', name: NO_BUNDLE, filter: { ...filter, bundleId: 'none' }, count: left(summary.data?.bundles, (row) => row.bundleId === null), drop: { set: { bundleId: null }, what: '묶음을', to: null } } satisfies TaskGroup,
  ].filter((group) => !bundleKey || group.key === bundleKey);
  const groups = by === 'assignee' ? byAssignee() : by === 'bundle' ? byBundle() : byStatus;

  const leaveBundle = () => router.push(path, { scroll: false });
  const narrowed = who !== undefined || types.length > 0;
  const clear = () => { setWho(undefined); setTypes([]); };
  // 고른 순서가 아니라 프로젝트에 정해진 순서로 둔다.
  const toggleType = (id: string) => setTypes(project.types.filter((type) => (type.id === id) !== types.includes(type.id)).map((type) => type.id));

  const mine = project.members.some((member) => member.id === me?.id);
  const type = project.types.find((each) => each.id === types[0]);
  const quick = project.canEdit && (
    <QuickAdd
      card={view === 'board'}
      preset={{ projectId: project.id, ...(bundle && { bundleId: bundle.id }), ...(type && { typeId: type.id }), ...(who !== undefined && { assigneeId: who }) }}
      // 지금 거른 조건을 이어받으므로 어떻게 등록되는지 알린다.
      note={(narrowed || bundle) && <span className="shrink-0 text-[12.5px]">{ro([bundle?.name, whoName ?? (mine ? me!.name : NOBODY), type?.name].filter(Boolean).join(', '))} 등록됩니다</span>}
    />
  );
  const nothing = summary.data && (by === 'status' || !wide ? !total(summary.data.columns) : groups.every((group) => !group.count));
  const empty = (
    <Empty>
      <p>{narrowed ? '조건에 맞는 업무가 없습니다.' : by === 'status' || !wide ? '업무가 없습니다. 할 일을 적어 보세요.' : '남은 업무가 없습니다.'}</p>
      {narrowed && <button type="button" className="btn mt-4" onClick={clear}>조건 지우기</button>}
    </Empty>
  );
  const keys = [`${project.key}-000`];

  return (
    <TaskScreen
      roomy={wide && view === 'board'} scope={`${view} ${by} ${bundleKey} ${who} ${types}`}
      header={(
        <TopBar>
          <h1 className="title min-w-0"><Swap project={project} bundleKey={bundleKey} bundleName={bundleKey === 'none' ? NO_BUNDLE : bundle?.name} /></h1>
          {bundle && project.canEdit && <BundleEditor key={bundle.id} projectId={project.id} bundle={bundle} onDeleted={leaveBundle} />}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <div className="flex items-center gap-1 max-md:hidden">
              <Kinds project={project} counts={summary.data?.types ?? []} chosen={types} toggle={toggleType} clear={() => setTypes([])} />
              <Choose
                align="right" buttonClass="chip chip-plain" button={<>{BY.find(([value]) => value === by)![1]}<Icon name="down" /></>} value={by} onChoose={setBy}
                options={BY.map(([value, label]) => ({ value, label }))}
              />
              <div role="group" aria-label="보기" className="seg">
                <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>목록</button>
                <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>현황판</button>
              </div>
            </div>
            <ProjectSettingsLink project={project} />
            <div className="md:hidden"><NewsBell /></div>
          </div>
        </TopBar>
      )}
    >
      {project.description && <p className="line-clamp-2 px-[18px] pb-2 whitespace-pre-wrap text-muted md:hidden">{project.description}</p>}
      <People people={people} nobody={left(summary.data?.people, (row) => row.assigneeId === null)} all={left(summary.data?.people, () => true)} meId={me?.id} who={who} choose={(next) => setWho(next === who ? undefined : next)} />
      {summary.error && <div className="px-5 py-2"><ErrorText error={summary.error} /></div>}
      {wide === false && <PhoneList project={project} groups={byStatus} today={today} nothing={nothing ? empty : null} />}
      {wide && view === 'board' && <Lanes project={project} groups={groups} by={by} today={today} quick={quick} ready={!!summary.data} empty={nothing && narrowed ? empty : null} />}
      {wide && view === 'list' && (
        <>
          {quick}
          <ListArea keys={keys}>
            {nothing ? empty : groups.filter((group) => group.count).map((group) => <ListGroup key={group.key} project={project} group={group} today={today} />)}
          </ListArea>
        </>
      )}
    </TaskScreen>
  );
}

/** 목록으로 볼 때의 한 무리. 완료한 업무는 접어 둔다. */
function ListGroup({ project, group, today }: { project: ProjectDetail; group: TaskGroup; today: string }) {
  const done = group.status?.kind === 'done';
  const [open, setOpen] = useState(!done);
  const query = useGroup(project.id, group.filter, group.status?.id, open);
  const gone = query.data?.[0]?.assignee;
  const name = <>{group.mark}{group.name === '빠진 멤버' && gone ? `${gone.name} (빠진 멤버)` : group.name}</>;
  return (
    <Group name={name} count={group.count} {...(done && { open, onToggle: () => setOpen(!open) })}>
      {open && <GroupRows query={query} today={today} />}
    </Group>
  );
}

const GroupRows = ({ query, today }: { query: ReturnType<typeof useGroup>; today: string }) => (
  <Loadable query={query}>
    <ul>{query.data?.map((task) => <TaskRow key={task.id} task={task} today={today} extra="bundle" />)}</ul>
    <div className="px-5 pb-3 empty:hidden"><MoreButton query={query} /></div>
  </Loadable>
);

/** 휴대폰에서는 상태 하나씩 본다. 처음에는 진행 중을 보인다. */
function PhoneList({ project, groups, today, nothing }: { project: ProjectDetail; groups: TaskGroup[]; today: string; nothing: ReactNode }) {
  const [chosen, setChosen] = useState(() => project.statuses.find((status) => status.kind === 'in_progress')!.id);
  const group = groups.find((each) => each.key === chosen) ?? groups[0]!;
  return (
    <>
      <div role="group" aria-label="상태" className="seg mx-3.5 mb-2.5 overflow-x-auto [scrollbar-width:none]">
        {groups.map((each) => <button key={each.key} type="button" aria-pressed={each === group} className="flex-1 px-2" onClick={() => setChosen(each.key)}>{each.name} {each.count}</button>)}
      </div>
      {nothing || <PhoneRows key={group.key} projectId={project.id} group={group} today={today} />}
    </>
  );
}

function PhoneRows({ projectId, group, today }: { projectId: string; group: TaskGroup; today: string }) {
  const query = useGroup(projectId, group.filter, group.status!.id);
  return (
    <ListArea keys={[]}>
      <GroupRows query={query} today={today} />
      {query.data && !query.data.length && <Empty>이 상태인 업무가 없습니다.</Empty>}
    </ListArea>
  );
}

/** 제목을 누르면 다른 프로젝트나 묶음으로 바꾼다. */
function Swap({ project, bundleKey, bundleName }: { project: ProjectDetail; bundleKey: string | null; bundleName?: string }) {
  const router = useRouter();
  const { data: projects } = useProjects();
  const { data: bundles } = useAllBundles();
  const list = bundles?.get(project.id)?.items ?? [];
  return (
    <Popover
      className="-ml-2 min-w-0" menuClass="min-w-56" buttonClass="flex max-w-full items-center gap-0.5 rounded-[7px] pr-1 pl-2 hover:bg-rail aria-expanded:bg-rail"
      button={<><span className="sr-only">프로젝트 바꾸기, 지금 </span><span className="truncate">{bundleName ? <><span className="font-medium text-muted">{project.name}</span><Icon name="right" className="inline size-4 text-edge" />{bundleName}</> : project.name}</span><Icon name="down" className="size-5 text-muted" /></>}
    >
      {(close) => {
        const go = (href: string) => () => { close(); router.push(href); };
        const sub = (key: string, name: string) => <button key={key} type="button" role="menuitemradio" aria-checked={bundleKey === key} className="item pl-7" onClick={go(`/projects/${project.id}?bundle=${key}`)}><span className="truncate">{name}</span></button>;
        return (
          <>
            {projects?.map((each) => (
              <div key={each.id}>
                <button type="button" role="menuitemradio" aria-checked={each.id === project.id && !bundleKey} className="item" onClick={go(`/projects/${each.id}`)}><span className="truncate">{each.name}</span></button>
                {each.id === project.id && list.length > 0 && <>{list.map((bundle) => sub(bundle.id, bundle.name))}{sub('none', NO_BUNDLE)}</>}
              </div>
            ))}
            <div className="mt-1.5 border-t border-line pt-1.5"><Link href="/projects" role="menuitem" className="item text-muted">모든 프로젝트 보기</Link></div>
          </>
        );
      }}
    </Popover>
  );
}

interface KindsProps { project: ProjectDetail; counts: BoardSummary['types']; chosen: string[]; toggle: (id: string) => void; clear: () => void }

/** 유형으로 거른다. 여러 개를 고를 수 있다. */
function Kinds({ project, counts, chosen, toggle, clear }: KindsProps) {
  const of = (id: string) => counts.find((row) => row.typeId === id);
  // 많이 쓰는 순서는 거르지 않은 수로 정해, 조건을 바꿔도 자리가 바뀌지 않게 한다.
  const ranked = [...project.types].sort((a, b) => (of(b.id)?.total ?? 0) - (of(a.id)?.total ?? 0));
  const label = !chosen.length ? '모든 유형' : chosen.length === 1 ? project.types.find((type) => type.id === chosen[0])?.name : `유형 ${chosen.length}개`;
  return (
    <Popover align="right" buttonClass={`chip ${chosen.length ? 'border-accent bg-soft hover:bg-soft-strong' : 'chip-plain'}`} button={<>{label}<Icon name="down" /></>}>
      {() => (
        <>
          {ranked.map((type) => {
            const on = chosen.includes(type.id);
            return (
              <button key={type.id} type="button" role="menuitemcheckbox" aria-checked={on} className="item" onClick={() => toggle(type.id)}>
                <span className={`grid size-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px] text-white ${on ? 'border-ink bg-ink' : 'border-edge bg-surface'}`}>{on && <Icon name="check" className="size-[13px]" />}</span>
                <TypeMark name={type.name} />{type.name}<span className="ml-auto pl-4 font-normal text-muted">{of(type.id)?.count ?? 0}</span>
              </button>
            );
          })}
          {chosen.length > 0 && <button type="button" role="menuitem" className="item mt-1.5 border-t border-line text-muted" onClick={clear}>모든 유형 보기</button>}
        </>
      )}
    </Popover>
  );
}

interface Person { id: string; name: string; left: number }

/** 나를 먼저, 그다음은 남은 업무가 많은 사람부터 둔다. */
const rankPeople = (project: ProjectDetail, rows: BoardSummary['people'], doneId: string, meId?: string): Person[] =>
  project.members
    .map(({ id, name }) => ({ id, name, left: total(rows.filter((row) => row.assigneeId === id && row.statusId !== doneId)) }))
    .sort((a, b) => Number(b.id === meId) - Number(a.id === meId) || b.left - a.left);

interface PeopleProps { people: Person[]; nobody: number; all: number; meId?: string; who: Who; choose: (who: Who) => void }

/** 담당자별로 남은 업무 수를 보이고, 누르면 그 사람 업무만 남긴다. 자리가 모자라면 "더 보기"로 접는다. */
function People({ people, nobody, all, meId, who, choose }: PeopleProps) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(800);
  const [find, setFind] = useState('');
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  // 전체와 담당자 없음, 더 보기의 자리를 빼고 한 사람에 108씩 준다. 그래도 넘치면 옆으로 넘긴다.
  const fits = people.length * 108 <= room - 230 ? people.length : Math.max(3, Math.floor((room - 330) / 108));
  const visible = people.slice(0, fits);
  const chosen = people.find((person) => person.id === who);
  if (chosen && !visible.includes(chosen)) visible[visible.length - 1] = chosen;
  const chip = (id: Who, label: ReactNode, count: number) => (
    <button key={id === undefined ? 'all' : id ?? 'none'} type="button" aria-pressed={who === id} className="group chip" onClick={() => choose(id)}>
      {label}<span className="font-medium text-muted group-aria-pressed:text-inherit">{count}</span>
    </button>
  );
  const face = (person: Person) => <><Avatar name={person.name} mine={person.id === meId} className="-ml-1 size-5 text-[11px]" />{person.name}</>;
  return (
    <div ref={box} className="shrink-0 max-md:mb-2.5 md:border-b md:border-line">
      <div role="group" aria-label="담당자로 거르기" className="flex gap-1.5 overflow-x-auto px-3.5 py-0.5 [scrollbar-width:none] md:px-5 md:py-[9px]">
        {chip(undefined, '전체', all)}
        {visible.map((person) => chip(person.id, face(person), person.left))}
        {chip(null, NOBODY, nobody)}
        {people.length > visible.length && (
          <Popover kind="dialog" label="담당자 더 보기" align="right" menuClass="w-60" buttonClass="chip chip-plain" button={<>더 보기 {people.length - visible.length}<Icon name="down" /></>}>
            {(close) => {
              const hits = people.filter((person) => person.name.includes(find.trim()));
              return (
                <>
                  <input data-focus aria-label="이름으로 찾기" placeholder="이름으로 찾기" autoComplete="off" className="mb-1.5 h-9 w-full rounded-[7px] border border-edge px-2.5" value={find} onChange={(e) => setFind(e.target.value)} />
                  {hits.map((person) => (
                    <button key={person.id} type="button" aria-pressed={who === person.id} className="item aria-pressed:bg-soft" onClick={() => { close(); setFind(''); choose(person.id); }}>
                      <Avatar name={person.name} mine={person.id === meId} />{person.name}<span className="ml-auto pl-3 font-normal text-muted">{person.left}</span>
                    </button>
                  ))}
                  {!hits.length && <p className="px-2.5 py-2 text-muted">찾는 이름이 없습니다.</p>}
                </>
              );
            }}
          </Popover>
        )}
      </div>
    </div>
  );
}
