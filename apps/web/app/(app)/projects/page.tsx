'use client';

import type { ProjectDetail } from '@ilgam/contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ArchivedProjects } from '@/components/project-archive';
import { ErrorText, Loadable } from '@/components/ui';
import { api } from '@/lib/api';
import { useMe, useProjects, useSave } from '@/lib/queries';

export default function ProjectsPage() {
  const { data: me } = useMe();
  const projects = useProjects();
  return (
    <>
      <h1 className="title">프로젝트</h1>
      {me?.isAdmin && <CreateProject />}
      {me && !me.isAdmin && <p className="text-muted">프로젝트는 관리자가 만듭니다. 들어가야 할 프로젝트가 보이지 않으면 관리자에게 넣어 달라고 요청하세요.</p>}
      <Loadable query={projects}>
        {!projects.data?.length && <p className="py-10 text-center text-muted">볼 수 있는 프로젝트가 없습니다. 관리자에게 요청하세요.</p>}
        <ul className="flex flex-col gap-2">
          {projects.data?.map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${p.id}`} className="panel block p-4 hover:border-edge">
                <span className="font-medium">{p.name}</span>
                {p.isPublic && <span className="ml-2 text-sm text-muted">전체 공개</span>}
                {!p.canEdit && <span className="ml-2 text-sm text-muted">보기만</span>}
                {p.description && <span className="mt-1 line-clamp-2 block text-sm text-muted">{p.description}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </Loadable>
      {me?.isAdmin && <ArchivedProjects />}
    </>
  );
}

function CreateProject() {
  const router = useRouter();
  const [name, setName] = useState('');
  const create = useSave((body: { name: string }) => api<ProjectDetail>('/projects', 'POST', body), 'projects');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ name }, { onSuccess: (project) => router.push(`/projects/${project.id}`) });
  };
  return (
    <form onSubmit={submit} className="panel p-4">
      <label htmlFor="new-project" className="heading mb-2 block">새 프로젝트 만들기</label>
      <div className="flex gap-2">
        <input id="new-project" className="field" placeholder="프로젝트 이름" maxLength={50} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-main shrink-0" disabled={create.isPending || !name.trim()}>만들기</button>
      </div>
      <p className="mt-2 text-sm text-muted">만들면 그 프로젝트의 현황판이 열립니다. 함께 쓸 멤버는 프로젝트 이름 옆의 설정(톱니)에서 넣습니다.</p>
      <ErrorText error={create.error} />
    </form>
  );
}
