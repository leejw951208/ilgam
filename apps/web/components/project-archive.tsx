'use client';

import type { ArchivedProject, ProjectDetail } from '@ilgam/contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/dates';
import { useArchivedProjects, useSave } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { useToast } from './toast';
import { ErrorText } from './ui';

/** 프로젝트 설정의 맨 아래에 두는 보관. 관리자에게만 보인다. */
export function ArchiveProject({ project }: { project: ProjectDetail }) {
  const client = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const refresh = () => {
    // 지금 보고 있는 이 프로젝트는 다시 읽지 않는다. 읽으면 화면을 옮기기 전에 "찾을 수 없습니다"가 잠깐 보인다.
    void client.invalidateQueries({ queryKey: ['projects'], predicate: ({ queryKey }) => queryKey[1] !== project.id });
    void client.invalidateQueries({ queryKey: ['tasks'] });
    void client.invalidateQueries({ queryKey: ['activities'] });
  };
  const undo = () => api(`/projects/${project.id}/restore`, 'POST').then(
    () => { void client.invalidateQueries(); toast('프로젝트를 되돌렸습니다'); },
    (error) => toast(error instanceof Error ? error.message : '되돌리지 못했습니다.'),
  );
  const archive = useMutation({
    mutationFn: () => api<void>(`/projects/${project.id}`, 'DELETE'),
    onSuccess: () => {
      router.replace('/projects');
      refresh();
      toast(`‘${project.name}’ 프로젝트를 보관했습니다`, { label: '되돌리기', run: undo });
    },
  });
  return (
    <section>
      <h2 className="heading mb-1.5">프로젝트 보관</h2>
      <div className="panel flex flex-col gap-3 p-4">
        <p className="text-muted">
          보관하면 이 프로젝트와 그 안의 업무가 모든 사람에게 보이지 않습니다. 지워지지는 않습니다. 프로젝트 화면의 “보관한 프로젝트”에서 되돌리거나 완전히 지울 수 있습니다.
        </p>
        {asking ? (
          <div role="alertdialog" aria-label="프로젝트 보관" className="flex flex-wrap items-center justify-end gap-2 rounded-md bg-late-soft py-2 pr-2 pl-3">
            <p className="mr-auto font-medium">‘{project.name}’ 프로젝트를 보관할까요?</p>
            <button type="button" className="btn" onClick={() => setAsking(false)}>그만두기</button>
            <button type="button" autoFocus className="btn border-late bg-late font-bold text-white hover:bg-late" disabled={archive.isPending} onClick={() => archive.mutate()}>보관</button>
          </div>
        ) : <div><button type="button" className="btn" onClick={() => setAsking(true)}>이 프로젝트 보관</button></div>}
        <ErrorText error={archive.error} />
      </div>
    </section>
  );
}

function Archived({ project, today }: { project: ArchivedProject; today: string }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const restore = useSave(() => api(`/projects/${project.id}/restore`, 'POST'), 'projects', 'tasks');
  const purge = useSave(() => api<void>(`/projects/${project.id}/permanent`, 'DELETE'), 'projects', 'tasks');
  const busy = restore.isPending || purge.isPending;
  return (
    <li className="panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <p className="truncate font-medium">{project.name}</p>
          <p className="text-sm text-muted">
            업무 {project.taskCount}개 · {project.archivedBy ? `${project.archivedBy.name} 님이 ` : ''}<time dateTime={project.archivedAt}>{formatWhen(project.archivedAt, today)}</time>에 보관
          </p>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => restore.mutate(undefined, { onSuccess: () => toast(`‘${project.name}’ 프로젝트를 되돌렸습니다`) })}>되돌리기</button>
        {!asking && <button type="button" className="btn-text" disabled={busy} onClick={() => setAsking(true)}>완전히 지우기</button>}
      </div>
      {asking && (
        <form
          role="alertdialog" aria-label="프로젝트 완전히 지우기" className="mt-3 flex flex-col gap-2 rounded-md bg-late-soft p-3"
          onSubmit={(e) => { e.preventDefault(); if (typed.trim() === project.name) purge.mutate(undefined, { onSuccess: () => toast(`‘${project.name}’ 프로젝트를 완전히 지웠습니다`) }); }}
        >
          <p className="font-medium">이 프로젝트의 업무 {project.taskCount}개와 댓글, 파일, 묶음, 설정이 모두 지워지고 되돌릴 수 없습니다.</p>
          <label className="text-sm" htmlFor={`purge-${project.id}`}>지우려면 프로젝트 이름 <b>{project.name}</b>을(를) 그대로 적으세요.</label>
          <div className="flex flex-wrap gap-2">
            <input id={`purge-${project.id}`} autoFocus className="field min-w-40 flex-1" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <button type="button" className="btn" onClick={() => { setAsking(false); setTyped(''); }}>그만두기</button>
            <button className="btn border-late bg-late font-bold text-white hover:bg-late" disabled={busy || typed.trim() !== project.name}>완전히 지우기</button>
          </div>
        </form>
      )}
      <ErrorText error={restore.error ?? purge.error} />
    </li>
  );
}

/** 보관한 프로젝트 목록. 프로젝트 화면에서 관리자에게만, 보관한 것이 있을 때만 보인다. */
export function ArchivedProjects() {
  const query = useArchivedProjects(true);
  const today = useToday();
  if (!query.data?.length) return null;
  return (
    <section>
      <h2 className="heading mb-1.5">보관한 프로젝트 <span className="font-medium text-muted">{query.data.length}</span></h2>
      <p className="mb-2 text-sm text-muted">보관한 프로젝트는 관리자의 이 목록에만 보입니다. 되돌리면 멤버와 업무가 그대로 돌아옵니다.</p>
      <ul className="flex flex-col gap-2">{query.data.map((project) => <Archived key={project.id} project={project} today={today} />)}</ul>
    </section>
  );
}
