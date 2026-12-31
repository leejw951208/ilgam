'use client';

import type { Bundle, Me, ProjectDetail, StatusCounts } from '@ilgam/contract';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { isComposingEnter } from '@/lib/ime';
import { useBundles, useProjects, useSave } from '@/lib/queries';
import { Avatar, Icon, Logo, Seg } from './marks';
import { NewsBell } from './project-tools';
import { ErrorText } from './ui';

const item = (active: boolean) =>
  `flex min-h-9 items-center rounded-l-md pr-4 pl-2.5 ${active ? 'bg-surface font-bold text-ink' : 'font-medium text-nav hover:bg-line'}`;

export function Sidebar({ me }: { me: Me }) {
  const path = usePathname();
  const { data: projects } = useProjects();
  const inPath = path.match(/^\/projects\/([^/]+)/)?.[1];
  const project = projects?.find((p) => p.id === (inPath ?? me.lastProjectId)) ?? projects?.[0];
  return (
    // 종에서 펼쳐지는 이력이 본문 위로 올라오게 한다.
    <aside className="sticky top-0 z-20 hidden h-dvh flex-col bg-ground pt-[18px] pb-7 pl-3 md:flex">
      <div className="flex h-8 items-center justify-between pr-3">
        <Link href="/" className="flex h-8 items-center px-2.5"><Logo /></Link>
        <NewsBell align="left" />
      </div>
      <nav aria-label="주 메뉴" className="mt-[18px] flex min-h-0 flex-1 flex-col">
        <Link href="/" aria-current={path === '/' ? 'page' : undefined} className={item(path === '/')}>내 업무</Link>
        <Link href="/search" aria-current={path === '/search' ? 'page' : undefined} className={item(path === '/search')}>검색</Link>
        <h2 className="shrink-0 pt-4 pr-4 pb-1.5 pl-2.5 text-[13px] font-semibold text-muted">프로젝트</h2>
        <ProjectSwitch key={path} name={project?.name} projects={projects ?? []} canCreate={me.isAdmin} />
        {project && <Bundles projectId={project.id} canEdit={project.canEdit} />}
        <Link href="/settings" aria-current={path === '/settings' ? 'page' : undefined} className={`mt-auto shrink-0 gap-[9px] ${item(path === '/settings')}`}>
          <Avatar name={me.name} mine /><span className="min-w-0 flex-1 truncate font-semibold">{me.name}</span><span className="text-[13px] font-normal text-muted">설정</span>
        </Link>
      </nav>
    </aside>
  );
}

/** 지금 프로젝트의 묶음과 진행 정도. 누르면 현황판에 그 묶음의 업무만 남는다. */
function Bundles({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const { data } = useBundles(projectId);
  const base = `/projects/${projectId}`;
  const onBoard = usePathname() === base;
  const chosen = useSearchParams().get('bundle');
  const row = (key: string | null, name: string, counts: StatusCounts) => {
    const total = counts.todo + counts.in_progress + counts.custom + counts.done;
    const active = onBoard && chosen === key;
    return (
      <Link
        key={key ?? 'all'} href={key ? `${base}?bundle=${key}` : base} aria-current={active ? 'page' : undefined}
        aria-label={`${name}, ${total}개 중 ${counts.done}개 완료`}
        className={`block shrink-0 rounded-l-md py-2 pr-4 pl-2.5 ${active ? 'bg-surface font-bold text-ink' : 'font-medium text-nav hover:bg-line'}`}
      >
        <span className="flex justify-between gap-2.5"><span className="truncate">{name}</span><span className={`text-[13px] whitespace-nowrap ${active ? '' : 'font-normal text-muted'}`}>{counts.done}/{total}</span></span>
        <Seg counts={counts} />
      </Link>
    );
  };
  return (
    <>
      <h2 className="flex shrink-0 justify-between pt-4 pr-4 pb-1.5 pl-2.5 text-[13px] font-semibold text-muted">묶음<span className="font-normal">완료/전체</span></h2>
      <div className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
        {data && row(null, '전체 업무', data.all)}
        {data?.items.map((bundle: Bundle) => row(bundle.id, bundle.name, bundle.counts))}
        {data && data.items.length > 0 && row('none', '묶음 없음', data.none)}
        {canEdit && <AddBundle projectId={projectId} />}
      </div>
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
    return <button type="button" className="flex min-h-9 shrink-0 items-center gap-2 rounded-l-md pr-4 pl-2.5 text-left text-muted hover:bg-line hover:text-ink" onClick={() => setOpen(true)}><Icon name="plus" className="size-3.5" />묶음 추가</button>;
  }
  return (
    <form onSubmit={submit} className="mr-3 shrink-0 py-1">
      <input
        autoFocus aria-label="새 묶음 이름" placeholder="묶음 이름을 적고 Enter" maxLength={50} className="h-9 w-full rounded-md border border-edge bg-surface px-2.5"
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

/** 프로젝트 선택 상자 안에서 이름과 키를 적어 새 프로젝트를 만든다. 만들면 그 프로젝트로 간다. */
function NewProject() {
  const router = useRouter();
  const [writing, setWriting] = useState(false);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const create = useSave((body: { name: string; key: string }) => api<ProjectDetail>('/projects', 'POST', body), 'projects');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && key.trim() && !create.isPending) create.mutate({ name, key }, { onSuccess: (project) => router.push(`/projects/${project.id}`) });
  };
  if (!writing) {
    return (
      <button type="button" className="flex min-h-[34px] w-full items-center gap-2 rounded px-2.5 text-left font-semibold hover:bg-now-soft" onClick={() => setWriting(true)}>
        <Icon name="plus" className="size-3.5" />새 프로젝트
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="p-1">
      <input
        autoFocus aria-label="새 프로젝트 이름" placeholder="프로젝트 이름" maxLength={50} className="h-9 w-full rounded-md border border-edge bg-surface px-2.5"
        value={name} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault(); }}
      />
      <div className="mt-1 flex gap-1">
        <input
          aria-label="새 프로젝트 키" placeholder="키 (예: WEB)" maxLength={10} autoCapitalize="characters" autoComplete="off" spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-md border border-edge bg-surface px-2.5 uppercase placeholder:normal-case" value={key} onChange={(e) => setKey(e.target.value)}
        />
        <button className="h-9 shrink-0 rounded-md border border-accent bg-accent px-3 font-bold text-white hover:bg-done disabled:opacity-50" disabled={create.isPending || !name.trim() || !key.trim()}>만들기</button>
      </div>
      <ErrorText error={create.error} />
    </form>
  );
}

function ProjectSwitch({ name, projects, canCreate }: { name?: string; projects: { id: string; name: string }[]; canCreate: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const link = 'flex min-h-[34px] items-center rounded px-2.5 font-medium hover:bg-now-soft';
  return (
    <div ref={box} className="relative mr-3 shrink-0">
      <button ref={button} type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-[42px] w-full items-center gap-2 rounded-md border border-edge bg-mist px-2.5 text-left text-[15px] font-bold tracking-[-0.015em] hover:bg-surface">
        <span className="sr-only">프로젝트 바꾸기, 지금 </span><span className="min-w-0 flex-1 truncate">{name ?? '프로젝트 없음'}</span><Icon name="updown" />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-96 overflow-y-auto rounded-md border border-edge bg-surface p-1 shadow-lg">
          <ul>{projects.map((p) => <li key={p.id}><Link href={`/projects/${p.id}`} className={link}>{p.name}</Link></li>)}</ul>
          <div className={projects.length ? 'mt-1 border-t border-line pt-1' : ''}>
            {canCreate && <NewProject />}
            <Link href="/projects" className={`${link} text-muted`}>모든 프로젝트 보기</Link>
          </div>
        </div>
      )}
    </div>
  );
}
