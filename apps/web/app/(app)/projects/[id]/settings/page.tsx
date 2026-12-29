'use client';

import type { ProjectDetail, ProjectMember, Role, UpdateProjectBody } from '@ilgam/contract';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ActivityList } from '@/components/activity-list';
import { ErrorText, Field, Loadable } from '@/components/ui';
import { api, fieldError } from '@/lib/api';
import { useMe, useProject, useSave, useUsers } from '@/lib/queries';

export default function ProjectSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const query = useProject(id);
  const project = query.data;
  return (
    <Loadable query={query}>
      {project && (
        <>
          <div>
            <Link href={`/projects/${id}`} className="text-sm text-muted underline underline-offset-4">{project.name}</Link>
            <h1 className="mt-1 text-xl font-bold">{project.canManage ? '프로젝트 설정' : '멤버와 이력'}</h1>
          </div>
          {project.canManage && <InfoForm project={project} />}
          <Members project={project} />
          <section>
            <h2 className="heading mb-1.5">설정 이력</h2>
            <ActivityList path={`/projects/${id}/activities`} />
          </section>
        </>
      )}
    </Loadable>
  );
}

function InfoForm({ project }: { project: ProjectDetail }) {
  const { data: me } = useMe();
  // 바뀐 항목만 보내야 그사이 다른 사람이 고친 항목을 되돌리지 않는다.
  const [opened, setOpened] = useState(project);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [isPublic, setIsPublic] = useState(project.isPublic);
  const save = useSave((body: UpdateProjectBody) => api<ProjectDetail>(`/projects/${project.id}`, 'PATCH', body), 'projects', 'tasks');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      ...(name !== opened.name && { name }),
      ...(description !== opened.description && { description }),
      ...(isPublic !== opened.isPublic && { isPublic }),
    }, { onSuccess: () => setOpened({ ...opened, name, description, isPublic }) });
  };
  return (
    <form onSubmit={submit} className="panel flex flex-col gap-4 p-4">
      <Field label="이름" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} error={fieldError(save.error, 'name')} />
      <div>
        <label htmlFor="description" className="mb-1 block text-sm font-medium">설명</label>
        <textarea id="description" className="field" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {me?.isAdmin && (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 accent-done" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          전체 공개 (속하지 않은 멤버도 볼 수 있음)
        </label>
      )}
      <ErrorText error={save.error} />
      <div className="flex items-center gap-3">
        <button className="btn" disabled={save.isPending}>저장</button>
        {save.isSuccess && <span role="status" className="text-sm text-ink">저장했습니다</span>}
      </div>
    </form>
  );
}

function Members({ project }: { project: ProjectDetail }) {
  const { data: me } = useMe();
  const { data: users } = useUsers(project.canManage);
  const [adding, setAdding] = useState('');
  const path = (userId: string) => `/projects/${project.id}/members/${userId}`;
  const put = useSave(({ userId, role }: { userId: string; role: Role }) => api<ProjectMember>(path(userId), 'PUT', { role }), 'projects', 'tasks');
  const remove = useSave((userId: string) => api<void>(path(userId), 'DELETE'), 'projects', 'tasks');
  const candidates = users?.filter((u) => !project.members.some((m) => m.id === u.id)) ?? [];
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (adding) put.mutate({ userId: adding, role: 'member' }, { onSuccess: () => setAdding('') });
  };
  return (
    <section>
      <h2 className="heading mb-1.5">멤버 {project.members.length}명</h2>
      <ul className="panel divide-y divide-line">
        {project.members.map((m) => {
          const removable = project.canManage && (m.role === 'member' || me?.isAdmin);
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1">{m.name} <span className="text-sm text-muted">{m.loginId}</span></span>
              {me?.isAdmin ? (
                <select
                  className="chip" aria-label={`${m.name} 역할`} value={m.role} disabled={put.isPending}
                  onChange={(e) => put.mutate({ userId: m.id, role: e.target.value as Role })}
                >
                  <option value="member">멤버</option>
                  <option value="manager">프로젝트 관리자</option>
                </select>
              ) : <span className="text-sm text-muted">{m.role === 'manager' ? '프로젝트 관리자' : '멤버'}</span>}
              {removable && (
                <button
                  type="button" className="btn-text" aria-label={`${m.name} 빼기`} disabled={remove.isPending}
                  onClick={() => { if (confirm(`${m.name} 님을 이 프로젝트에서 뺄까요? 맡은 업무는 그대로 남습니다.`)) remove.mutate(m.id); }}
                >
                  빼기
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {project.canManage && candidates.length > 0 && (
        <form onSubmit={add} className="mt-2 flex gap-2">
          <select className="field" aria-label="넣을 멤버" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">넣을 멤버 고르기</option>
            {candidates.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.loginId})</option>)}
          </select>
          <button className="btn shrink-0" disabled={!adding || put.isPending}>넣기</button>
        </form>
      )}
      <ErrorText error={put.error ?? remove.error} />
    </section>
  );
}
