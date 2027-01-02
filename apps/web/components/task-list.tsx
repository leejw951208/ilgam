'use client';

import { DUE_RANGES, type DueRange, type Task } from '@ilgam/contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { daysLeft, formatDate, groupByDue, seoulDate } from '@/lib/dates';
import { useEditableProjects, useMe, useMyCounts, useMyTasks } from '@/lib/queries';
import { useStored } from '@/lib/use-stored';
import { useToday } from '@/lib/use-today';
import { useWide } from '@/lib/use-wide';
import { Avatar, Icon, NoFace, StatusMark, TypeMark } from './marks';
import { Choose } from './popover';
import { NewsBell } from './project-tools';
import { QuickAdd } from './quick-add';
import { DUE_VIEWS } from './sidebar';
import { StatusMenu } from './status';
import { canPick, openHere, TaskScreen, TopBar, usePicks, useTaskHref } from './task-screen';
import { Today } from './today';
import { ErrorText, Loadable, MoreButton } from './ui';

/** 남은 기간. 완료한 업무는 끝낸 날을 보인다. */
export function DueText({ task, today, className = '' }: { task: Task; today: string; className?: string }) {
  if (task.completedAt) {
    const done = seoulDate(new Date(task.completedAt));
    // 자리가 좁아 올해가 아니면 숫자로만 쓴다.
    const short = done.slice(0, 4) === today.slice(0, 4) ? formatDate(done, today).replace(/ \(.\)$/, '') : done.replaceAll('-', '.');
    return <span title={`${formatDate(done, today)} 완료`} className={`${className} text-muted`}>{short}<span className="sr-only"> 완료</span></span>;
  }
  if (!task.dueDate) return <span className={className} />;
  const tone = task.dueDate < today ? 'font-bold text-late' : task.dueDate === today ? 'font-bold text-ink' : 'text-muted';
  return <span title={formatDate(task.dueDate, today)} className={`${className} ${tone}`}>{daysLeft(task.dueDate, today)}</span>;
}

/** 번호 칸의 너비. 가장 긴 번호가 잘리지 않게 맞춰 줄마다 제목이 같은 곳에서 시작한다. */
export const keyWidth = (keys: string[]) => ({ '--key': `max(62px, ${Math.max(0, ...keys.map((key) => key.length)) * 0.64}em)` }) as CSSProperties;

const PC_COLS = 'md:grid-cols-[18px_26px_var(--key)_minmax(0,1fr)_24px_78px] md:@min-[620px]:grid-cols-[18px_26px_var(--key)_minmax(0,1fr)_minmax(0,124px)_24px_78px]';

interface RowProps {
  task: Task; today: string;
  /** 제목 뒤에 보일 것 */
  extra: 'project' | 'bundle';
  /** 담당자를 보일지. 내 업무에서는 모두 나라서 보이지 않는다. */
  people?: boolean;
}

/** 업무 한 줄. 휴대폰에서는 번호와 프로젝트를 제목 아래에 둔다. */
export function TaskRow({ task, today, extra, people = true }: RowProps) {
  const href = useTaskHref();
  const open = useSearchParams().get('task') === task.id;
  const { data: me } = useMe();
  const { picked, toggle, show } = usePicks();
  const pickable = canPick(task);
  const on = picked.has(task.id);
  useEffect(() => show(task), [show, task]);
  const assignee = task.assignee ? task.assignee.name + (task.assignee.isProjectMember ? '' : ' (빠진 멤버)') : '담당자 없음';
  const place = extra === 'project' ? task.project.name : task.bundle?.name ?? '';
  return (
    <li
      className={`group/row relative grid min-h-14 grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-line-soft py-1.5 pr-4 pl-[9px] md:h-[34px] md:min-h-0 md:px-5 md:py-0 ${PC_COLS} ${open ? 'bg-soft shadow-[inset_3px_0_0_var(--color-accent)]' : on ? 'bg-soft' : 'hover:bg-mist'}`}
    >
      {pickable ? (
        <button
          type="button" role="checkbox" aria-checked={on} aria-label={`${task.title} 고르기`} onClick={() => toggle(task)}
          className={`relative z-1 hidden size-[18px] place-items-center rounded-[5px] border-[1.5px] group-hover/row:opacity-100 hover:border-ink focus-visible:opacity-100 md:grid [@media(hover:none)]:opacity-100 ${on ? 'border-ink bg-ink text-white' : 'border-edge bg-surface text-transparent'} ${picked.size ? '' : 'opacity-0'}`}
        >
          <Icon name="check" className="size-[13px]" />
        </button>
      ) : <span className="hidden md:block" />}
      <StatusMenu task={task} className="max-md:row-span-2" size="size-[17px] md:size-4" />
      <span className="hidden truncate text-muted md:block">{task.key}</span>
      <span className="flex min-w-0 items-center gap-2">
        <Link
          href={href(task.id)} scroll={false} data-task={task.id} aria-current={open || undefined} title={task.title}
          onNavigate={(e) => { e.preventDefault(); openHere(href(task.id)); }}
          // 이미 열려 있으면 상세로 초점을 옮긴다.
          onClick={(e) => { if (open) { e.preventDefault(); document.querySelector<HTMLElement>('[data-detail]')?.focus(); } }}
          className={`min-w-0 scroll-mt-9 scroll-mb-3 truncate text-[15.5px] leading-[21px] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent md:text-sm ${task.completedAt ? 'font-medium text-muted' : 'font-semibold'}`}
        >
          {task.title}
        </Link>
        <Extras task={task} />
      </span>
      <span className="hidden min-w-0 items-center gap-1.5 text-muted md:@min-[620px]:flex"><TypeMark name={task.type.name} /><span className="truncate" title={place}>{place}</span></span>
      <span className="hidden md:block">{people && (task.assignee ? <Avatar name={assignee} mine={task.assignee.id === me?.id} /> : <NoFace className="block size-[22px]" />)}{people && <span className="sr-only">{assignee}</span>}</span>
      <DueText task={task} today={today} className="text-right text-[13.5px] whitespace-nowrap max-md:col-start-3 max-md:row-span-2 max-md:row-start-1" />
      <p className="col-start-2 row-start-2 flex gap-2.5 text-[13.5px] leading-[18px] whitespace-nowrap text-muted md:hidden"><span>{task.key}</span><span className="truncate">{extra === 'project' ? place : assignee}</span></p>
    </li>
  );
}

/** 댓글과 파일이 있으면 제목 옆에 개수를 보인다. */
export const Extras = ({ task }: { task: Task }) => (task.commentCount > 0 || task.fileCount > 0) && (
  <span className="flex shrink-0 gap-1.5 text-[12.5px] whitespace-nowrap text-muted">
    {task.commentCount > 0 && <span>댓글 {task.commentCount}</span>}
    {task.fileCount > 0 && <span>파일 {task.fileCount}</span>}
  </span>
);

interface GroupProps { name: ReactNode; count?: number; late?: boolean; children: ReactNode; /** 접었다 펼 수 있으면 펼쳐져 있는지 */ open?: boolean; onToggle?: () => void }

/** 구분 줄과 그 아래의 업무들. 구분 줄은 목록을 넘겨도 위에 남는다. */
export function Group({ name, count, late = false, open, onToggle, children }: GroupProps) {
  const head = 'flex h-[34px] w-full items-center gap-1.5 bg-band px-[18px] text-sm font-semibold md:h-[30px] md:px-5 md:text-[13px]';
  const text = <>{name}{count !== undefined && <span className={late ? '' : 'font-medium text-muted'}>{count}</span>}</>;
  return (
    <section>
      <h2 className={`sticky top-0 z-2 ${late ? 'text-late' : ''}`}>
        {onToggle
          ? <button type="button" aria-expanded={open} className={`${head} hover:bg-rail focus-visible:-outline-offset-2`} onClick={onToggle}><Icon name={open ? 'down' : 'right'} className="-ml-1 size-4 text-muted" />{text}</button>
          : <span className={head}>{text}</span>}
      </h2>
      {children}
    </section>
  );
}

/** 업무 줄이 놓이는 곳. PC에서는 이 안에서만 넘긴다. */
export const ListArea = ({ keys, children }: { keys: string[]; children: ReactNode }) => (
  <div data-list style={keyWidth(keys)} className="@container md:min-h-0 md:flex-1 md:overflow-y-auto md:pb-6">{children}</div>
);

export const Empty = ({ children }: { children: ReactNode }) => <div className="px-5 py-12 text-center text-muted">{children}</div>;

const GROUPS = [['due', '마감별'], ['status', '상태별'], ['project', '프로젝트별']] as const;
type Mode = (typeof GROUPS)[number][0];

interface TaskGroup { key: string; name: ReactNode; late?: boolean; tasks: Task[] }

function split(tasks: Task[], mode: Mode, today: string): TaskGroup[] {
  if (mode === 'due') return groupByDue(tasks, today).map((group) => ({ key: group.label, name: group.label, late: group.label === '지난 마감', tasks: group.tasks }));
  const groups = new Map<string, TaskGroup>();
  for (const task of tasks) {
    // 기본 상태는 프로젝트가 달라도 하나로 보고, 추가한 상태는 이름이 같으면 하나로 본다.
    const key = mode === 'project' ? task.project.id : task.status.kind === 'custom' ? `custom ${task.status.name}` : task.status.kind;
    const group: TaskGroup = groups.get(key) ?? { key, name: mode === 'project' ? task.project.name : <><StatusMark kind={task.status.kind} className="size-4" />{task.status.name}</>, tasks: [] };
    groups.set(key, group);
    group.tasks.push(task);
  }
  if (mode === 'project') return [...groups.values()];
  const rank = (key: string) => ['todo', 'in_progress'].indexOf(key) + 1 || 3;
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key));
}

/** 내가 맡은 업무. 마감으로 거르는 조건은 주소의 ?due=에 둔다. */
export function MyTasks() {
  const params = useSearchParams();
  const due = DUE_RANGES.find((range) => range === params.get('due'));
  const view = DUE_VIEWS.find((each) => each.due === due)!;
  const today = useToday();
  const wide = useWide();
  const { data: me } = useMe();
  const [chosen, setMode] = useStored<Mode>('ilgam.my.group', ['due', 'status', 'project']);
  const mode = wide ? chosen : 'due';
  const { data: counts } = useMyCounts(today);
  const query = useMyTasks(due, false, today);
  const tasks = query.data ?? [];
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  // 마감일 순으로 읽으므로 다른 기준으로 묶을 때는 끝까지 읽어야 무리와 개수가 맞는다.
  const whole = mode !== 'due';
  useEffect(() => { if (whole && hasNextPage && !isFetching && !isError) void fetchNextPage(); }, [whole, hasNextPage, isFetching, isError, fetchNextPage]);
  const groups = split(tasks, mode, today);
  return (
    <TaskScreen
      scope={`${due} ${mode}`}
      header={(
        <TopBar>
          <h1 className="title shrink-0 max-md:hidden">{due ? view.name : '내 업무'}</h1>
          <h1 className="title shrink-0 md:hidden">내 업무</h1>
          <Today />
          <div className="ml-auto md:hidden"><NewsBell /></div>
          <div role="group" aria-label="묶는 기준" className="seg ml-auto max-md:hidden">
            {GROUPS.map(([value, name]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{name}</button>)}
          </div>
        </TopBar>
      )}
    >
      <nav aria-label="마감으로 거르기" className="seg mx-3.5 mt-0.5 mb-2.5 md:hidden">
        {DUE_VIEWS.map((each) => <Link key={each.href} href={each.href} replace scroll={false} aria-current={each.due === due ? 'page' : undefined} className="flex-1 px-1">{each.name} {counts?.[each.due ?? 'all']}</Link>)}
      </nav>
      {/* 관리자는 담당자가 될 수 없어, 여기서 적어도 내 업무에 나오지 않는다. */}
      {wide && me && !me.isAdmin && <MyQuickAdd dueDate={due === 'today' ? today : undefined} />}
      <ListArea keys={tasks.map((task) => task.key)}>
        <Loadable query={query}>
          {!tasks.length && <Empty>{due ? '여기에 해당하는 업무가 없습니다.' : me?.isAdmin ? '관리자는 업무를 맡지 않습니다. 업무는 프로젝트에서 등록하세요.' : '맡은 업무가 없습니다. 할 일을 적어 보세요.'}</Empty>}
          {groups.map((group, i) => (
            // 아직 다 읽지 않았으면 마지막 무리의 개수는 틀리므로 보이지 않는다.
            <Group key={group.key} name={group.name} late={group.late} count={hasNextPage && (whole || i === groups.length - 1) ? undefined : group.tasks.length}>
              <ul>{group.tasks.map((task) => <TaskRow key={task.id} task={task} today={today} people={false} extra={mode === 'project' ? 'bundle' : 'project'} />)}</ul>
            </Group>
          ))}
          <div className="px-5 empty:hidden"><MoreButton query={query} /></div>
        </Loadable>
        {!due && <MyDone today={today} />}
      </ListArea>
    </TaskScreen>
  );
}

/** 제목만 적어 나에게 등록하는 줄. 어느 프로젝트에 들어가는지 보이고 바꿀 수 있다. */
function MyQuickAdd({ dueDate }: { dueDate?: string }) {
  const { editable, home } = useEditableProjects();
  const [chosen, setChosen] = useState<string>();
  const project = editable?.find((each) => each.id === chosen) ?? home;
  if (!project) return editable ? <p className="border-b border-line px-5 py-2.5 text-muted">업무를 등록할 수 있는 프로젝트가 없습니다. 관리자에게 프로젝트에 넣어 달라고 요청하세요.</p> : null;
  return (
    <QuickAdd
      preset={{ projectId: project.id, ...(dueDate && { dueDate }) }}
      note={editable!.length > 1 && (
        <Choose
          label={`등록할 프로젝트: ${project.name}`} align="right" buttonClass="chip chip-plain max-w-40" button={<><span className="truncate">{project.name}</span><Icon name="down" /></>}
          value={project.id} options={editable!.map((each) => ({ value: each.id, label: each.name }))} onChoose={setChosen}
        />
      )}
    />
  );
}

function MyDone({ today }: { today: string }) {
  const [open, setOpen] = useState(false);
  return <Group name="완료한 업무" open={open} onToggle={() => setOpen(!open)}>{open && <DoneList today={today} />}</Group>;
}

function DoneList({ today }: { today: string }) {
  const query = useMyTasks(undefined, true, today);
  return (
    <Loadable query={query}>
      {query.data?.length ? <ul>{query.data.map((task) => <TaskRow key={task.id} task={task} today={today} people={false} extra="project" />)}</ul> : <p className="px-5 py-3 text-muted">완료한 업무가 없습니다.</p>}
      <div className="px-5 empty:hidden"><MoreButton query={query} /></div>
      {query.isError && !!query.data && <ErrorText error={query.error} />}
    </Loadable>
  );
}
