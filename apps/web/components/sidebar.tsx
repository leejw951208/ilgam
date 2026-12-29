'use client';

import type { Me } from '@ilgam/contract';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useProjects } from '@/lib/queries';
import { Avatar, Icon, Logo } from './marks';

const item = (active: boolean) =>
  `flex min-h-9 items-center rounded-l-md pr-4 pl-2.5 ${active ? 'bg-surface font-bold text-ink' : 'font-medium text-nav hover:bg-line'}`;

export function Sidebar({ me }: { me: Me }) {
  const path = usePathname();
  const { data: projects } = useProjects();
  const inPath = path.match(/^\/projects\/([^/]+)/)?.[1];
  const project = projects?.find((p) => p.id === (inPath ?? me.lastProjectId)) ?? projects?.[0];
  return (
    <aside className="sticky top-0 hidden h-dvh flex-col bg-ground pt-[18px] pb-7 pl-3 md:flex">
      <Link href="/" className="flex h-8 items-center self-start px-2.5"><Logo /></Link>
      <nav aria-label="주 메뉴" className="mt-[18px] flex min-h-0 flex-1 flex-col">
        <Link href="/" aria-current={path === '/' ? 'page' : undefined} className={item(path === '/')}>내 업무</Link>
        <ProjectSwitch key={path} name={project?.name} projects={projects ?? []} />
        {project && <Link href={`/projects/${project.id}`} aria-current={path === `/projects/${project.id}` ? 'page' : undefined} className={item(path === `/projects/${project.id}`)}>전체 업무</Link>}
        <Link href="/settings" aria-current={path === '/settings' ? 'page' : undefined} className={`mt-auto gap-[9px] ${item(path === '/settings')}`}>
          <Avatar name={me.name} mine /><span className="min-w-0 flex-1 truncate font-semibold">{me.name}</span><span className="text-[13px] font-normal text-muted">설정</span>
        </Link>
      </nav>
    </aside>
  );
}

function ProjectSwitch({ name, projects }: { name?: string; projects: { id: string; name: string }[] }) {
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
    <div ref={box} className="relative mt-4 mr-3 mb-2">
      <button ref={button} type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-[42px] w-full items-center gap-2 rounded-md border border-edge bg-mist px-2.5 text-left text-[15px] font-bold tracking-[-0.015em] hover:bg-surface">
        <span className="sr-only">프로젝트 바꾸기, 지금 </span><span className="min-w-0 flex-1 truncate">{name ?? '프로젝트 없음'}</span><Icon name="updown" />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-96 overflow-y-auto rounded-md border border-edge bg-surface p-1 shadow-lg">
          <ul>{projects.map((p) => <li key={p.id}><Link href={`/projects/${p.id}`} className={link}>{p.name}</Link></li>)}</ul>
          <Link href="/projects" className={`${link} text-sm text-muted ${projects.length ? 'mt-1 border-t border-line' : ''}`}>모든 프로젝트</Link>
        </div>
      )}
    </div>
  );
}
