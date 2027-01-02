'use client';

import type { Bundle, DueRange, Me, ProjectDetail, ProjectSummary, StatusCounts } from '@ilgam/contract';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useState } from 'react';
import { api } from '@/lib/api';
import { isComposingEnter } from '@/lib/ime';
import { useAllBundles, useMyCounts, useProjects, useSave } from '@/lib/queries';
import { useStoredText } from '@/lib/use-stored';
import { useToday } from '@/lib/use-today';
import { Avatar, Icon, type IconName, Logo, Progress } from './marks';
import { useNewTask } from './new-task';
import { Popover } from './popover';
import { NewsBell } from './project-tools';
import { ErrorText } from './ui';

/** 내 업무를 마감으로 거르는 네 가지 */
export const DUE_VIEWS: { due?: DueRange; name: string; icon: IconName; href: string }[] = [
  { name: '모두', icon: 'tray', href: '/' },
  { due: 'late', name: '지난 마감', icon: 'flag', href: '/?due=late' },
  { due: 'today', name: '오늘', icon: 'calendar', href: '/?due=today' },
  { due: 'week', name: '이번 주', icon: 'clock', href: '/?due=week' },
];

const LINE = 'group flex w-full shrink-0 items-center gap-[9px] rounded-md text-nav hover:bg-ground-hover aria-[current]:bg-ground-on aria-[current]:font-semibold aria-[current]:text-ground-on-ink';
const ROW = `${LINE} h-8 px-2.5`;
const PROJECT = `${LINE} h-8 pr-2.5 pl-[29px]`;
const SUB = `${LINE} @container h-[30px] pr-2.5 pl-[35px]`;
const COUNT = 'ml-auto shrink-0 text-nav-muted group-aria-[current]:text-inherit';
const INPUT = 'h-9 w-full rounded-[7px] border border-edge bg-surface px-2.5';

const Head = ({ children }: { children: ReactNode }) => <h2 className="flex h-9 shrink-0 items-end justify-between px-2.5 pt-3.5 pb-1 text-[12.5px] font-medium text-nav-muted">{children}</h2>;

export function Sidebar({ me }: { me: Me }) {
  const path = usePathname();
  const params = useSearchParams();
  const newTask = useNewTask();
  const { data: projects } = useProjects();
  const { data: bundles } = useAllBundles();
  const { data: counts } = useMyCounts(useToday());
  const { folded, toggle } = useFolded();
  const current = (active: boolean) => (active ? 'page' : undefined);
  const due = params.get('due') ?? undefined;
  return (
    <aside id="menu" className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r border-ground-line bg-ground px-2.5 pt-2.5 pb-3 [scrollbar-width:thin] md:flex">
      <div className="mb-2 flex h-[38px] shrink-0 items-center justify-between pl-[9px]">
        <Link href="/" className="rounded-md"><Logo /></Link>
        <NewsBell align="left" />
      </div>
      <button type="button" className="btn btn-main mb-2 w-full shrink-0 justify-start px-2.5" onClick={newTask}>
        <Icon name="plus" className="size-[18px]" />새 업무<kbd className="ml-auto font-sans text-xs font-semibold opacity-80">N</kbd>
      </button>
      <nav aria-label="주 메뉴" className="flex flex-1 flex-col">
        <Link href="/search" aria-current={current(path === '/search')} className={ROW}><Icon name="search" className="size-[17px]" />검색</Link>
        <Head>내 업무</Head>
        {DUE_VIEWS.map((view) => (
          <Link key={view.href} href={view.href} aria-current={current(path === '/' && due === view.due)} className={ROW}>
            <Icon name={view.icon} className="size-[17px]" />{view.name}
            {counts && <span className={`${COUNT} ${view.due === 'late' && counts.late ? 'font-semibold text-nav-late' : ''}`}>{counts[view.due ?? 'all']}</span>}
          </Link>
        ))}
        <Head>
          <Link href="/projects" className="rounded hover:text-ink hover:underline">프로젝트</Link>
          {me.isAdmin && <NewProject />}
        </Head>
        {projects?.map((project) => (
          <ProjectRows
            key={project.id} project={project} list={bundles?.get(project.id)} here={path === `/projects/${project.id}`}
            inside={path.startsWith(`/projects/${project.id}`)} chosen={params.get('bundle')} folded={folded.includes(project.id)} onToggle={() => toggle(project.id)}
          />
        ))}
        <div className="mt-auto pt-3">
          <Link href="/settings" aria-current={current(path === '/settings')} className={ROW}>
            <Avatar name={me.name} mine /><span className="min-w-0 truncate">{me.name}</span><span className={COUNT}>설정</span>
          </Link>
        </div>
      </nav>
    </aside>
  );
}

/** 접어 둔 프로젝트들. 기기에 기억한다. */
function useFolded() {
  const [stored, store] = useStoredText('ilgam.menu.folded');
  const folded = stored?.split(',') ?? [];
  const toggle = (id: string) => {
    const next = folded.includes(id) ? folded.filter((each) => each !== id) : [...folded, id];
    store(next.join(',') || null);
  };
  return { folded, toggle };
}

interface ProjectRowsProps {
  project: ProjectSummary;
  list?: { items: Bundle[]; all: StatusCounts; none: StatusCounts };
  /** 이 프로젝트의 업무를 보고 있는지 */
  here: boolean;
  /** 설정까지 포함해 이 프로젝트 안에 있는지 */
  inside: boolean;
  chosen: string | null;
  /** 아래의 묶음을 접어 두었는지 */
  folded: boolean;
  onToggle: () => void;
}

/** 프로젝트와 그 아래 묶음. 묶음에는 완료한 만큼을 보이고, 이름 앞의 화살표로 접는다. */
function ProjectRows({ project, list, here, inside, chosen, folded, onToggle }: ProjectRowsProps) {
  const base = `/projects/${project.id}`;
  const ratio = ({ todo, in_progress, custom, done }: StatusCounts) => `${done}/${todo + in_progress + custom + done}`;
  // 숫자 자리를 가장 긴 것에 맞춰 막대가 줄마다 어긋나지 않게 한다. 빗금은 숫자보다 좁다.
  const longest = Math.max(3, ...(list ? [...list.items.map((each) => each.counts), ...(inside ? [list.none] : [])] : []).map((counts) => ratio(counts).length));
  const bundle = (key: string, name: string, counts: StatusCounts) => {
    const total = counts.todo + counts.in_progress + counts.custom + counts.done;
    return (
      <Link
        key={key} href={`${base}?bundle=${key}`} aria-current={here && chosen === key ? 'page' : undefined}
        aria-label={`${name}, ${total}개 중 ${counts.done}개 완료`} title={name} className={SUB}
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {/* 메뉴를 넓히면 길어지고, 좁히면 이름이 보이도록 더 빨리 짧아진다. */}
        <Progress done={counts.done} total={total} className="w-[calc(40cqw-36px)]" />
        <span className="shrink-0 text-right text-nav-muted group-aria-[current]:text-inherit" style={{ minWidth: `${longest - 0.4}ch` }}>{ratio(counts)}</span>
      </Link>
    );
  };
  const adding = inside && project.canEdit;
  const foldable = !!list?.items.length || adding;
  return (
    <>
      <div className="relative shrink-0">
        {foldable && (
          <button
            type="button" aria-expanded={!folded} aria-label={`${project.name} 묶음`} title={folded ? '묶음 펼치기' : '묶음 접기'} onClick={onToggle}
            className="absolute top-1 left-[3px] z-1 grid size-6 place-items-center rounded-md text-nav-muted outline-offset-0 hover:bg-ink/8 hover:text-ink"
          >
            <Icon name={folded ? 'right' : 'down'} className="size-[15px]" />
          </button>
        )}
        {/* 보고 있는 묶음이 접혀 있으면 어디에 있는지 알 수 있게 프로젝트에 표시한다. */}
        <Link href={base} aria-current={here && !chosen ? 'page' : here && folded ? 'true' : undefined} title={project.name} className={PROJECT}>
          <span className="min-w-0 truncate">{project.name}</span>
          {list && <span className={COUNT} aria-label={`남은 업무 ${list.all.todo + list.all.in_progress + list.all.custom}개`}>{list.all.todo + list.all.in_progress + list.all.custom}</span>}
        </Link>
      </div>
      {!folded && (
        <>
          {list?.items.map((each) => bundle(each.id, each.name, each.counts))}
          {inside && !!list?.items.length && bundle('none', '묶음 없음', list.none)}
          {adding && <AddBundle projectId={project.id} />}
        </>
      )}
    </>
  );
}

function AddBundle({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const create = useSave((body: { name: string }) => api<Bundle>(`/projects/${projectId}/bundles`, 'POST', body), 'tasks');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && !create.isPending) create.mutate({ name }, { onSuccess: () => { setName(''); setOpen(false); } });
  };
  if (!open) {
    return <button type="button" className={SUB} onClick={() => setOpen(true)}><Icon name="plus" className="size-3.5" />묶음 추가</button>;
  }
  return (
    <form onSubmit={submit} className="shrink-0 py-1 pl-3">
      <input
        autoFocus aria-label="새 묶음 이름" placeholder="묶음 이름을 적고 Enter" maxLength={50} className={INPUT}
        value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (!name.trim()) setOpen(false); }}
        onKeyDown={(e) => {
          if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault();
          if (e.key === 'Escape') { setName(''); setOpen(false); }
        }}
      />
      <ErrorText error={create.error} />
    </form>
  );
}

/** 이름과 키를 적어 새 프로젝트를 만든다. 만들면 그 프로젝트로 간다. */
function NewProject() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const create = useSave((body: { name: string; key: string }) => api<ProjectDetail>('/projects', 'POST', body), 'projects', 'tasks');
  return (
    <Popover kind="dialog" label="새 프로젝트" buttonClass="grid size-6 place-items-center rounded-md hover:bg-ground-hover hover:text-ink aria-expanded:bg-ground-hover" button={<Icon name="plus" className="size-[15px]" />} menuClass="w-72 p-3.5">
      {(close) => (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !key.trim() || create.isPending) return;
            create.mutate({ name, key }, { onSuccess: (project) => { setName(''); setKey(''); close(); router.push(`/projects/${project.id}`); } });
          }}
        >
          <p className="heading">새 프로젝트</p>
          <input
            data-focus aria-label="새 프로젝트 이름" placeholder="프로젝트 이름" maxLength={50} className={INPUT} value={name} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault(); }}
          />
          <input
            aria-label="새 프로젝트 키" placeholder="키 (예: WEB)" maxLength={10} autoCapitalize="characters" autoComplete="off" spellCheck={false}
            className={`${INPUT} uppercase placeholder:normal-case`} value={key} onChange={(e) => setKey(e.target.value)}
          />
          <p className="text-[12.5px] text-muted">키는 업무 번호 앞에 붙습니다. 영문으로 시작하는 영문·숫자 2~10자입니다.</p>
          <ErrorText error={create.error} />
          <button className="btn btn-main" disabled={create.isPending || !name.trim() || !key.trim()}>만들기</button>
        </form>
      )}
    </Popover>
  );
}
