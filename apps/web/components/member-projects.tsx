'use client';

import type { Role, User, UserProject } from '@ilgam/contract';
import { api } from '@/lib/api';
import { useSave, useUserProjects } from '@/lib/queries';
import { ErrorText, Loadable } from './ui';

function Row({ user, project }: { user: User; project: UserProject }) {
  // 없음을 고르면 프로젝트에서 빼고, 역할을 고르면 넣거나 역할을 바꾼다.
  const change = useSave(
    (role: Role | '') => (role
      ? api(`/projects/${project.id}/members/${user.id}`, 'PUT', { role })
      : api<void>(`/projects/${project.id}/members/${user.id}`, 'DELETE')),
    'users', 'projects', 'tasks',
  );
  const shown = change.isPending ? change.variables : project.role ?? '';
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{project.name}{project.isPublic && <span className="ml-2 text-sm text-muted">전체 공개</span>}</span>
        <select
          className={`chip ${shown ? 'font-semibold' : 'text-muted'}`} aria-label={`${project.name}에서 ${user.name} 님의 역할`}
          disabled={change.isPending} value={shown} onChange={(e) => change.mutate(e.target.value as Role | '')}
        >
          <option value="">속하지 않음</option>
          <option value="member">멤버</option>
          <option value="manager">프로젝트 관리자</option>
        </select>
      </div>
      <ErrorText error={change.error} />
    </li>
  );
}

/** 멤버 한 사람이 속할 프로젝트와 그 안에서의 역할을 정한다. 설정의 전체 멤버에서 관리자가 쓴다. */
export function MemberProjects({ user }: { user: User }) {
  const query = useUserProjects(user.id);
  return (
    <div className="mt-2 rounded-md bg-mist px-3 py-2">
      <p className="text-sm text-muted">
        {user.isAdmin
          ? '관리자는 속하지 않은 프로젝트도 모두 보고 고칠 수 있습니다. 속해 있으면 그 프로젝트에서 담당자로 고를 수 있습니다.'
          : '속한 프로젝트만 보고 업무를 등록합니다. 프로젝트 관리자는 그 프로젝트의 상태, 유형, 멤버, 휴지통도 관리합니다.'}
      </p>
      <Loadable query={query}>
        {query.data?.length
          ? <ul className="mt-1 divide-y divide-line">{query.data.map((project) => <Row key={project.id} user={user} project={project} />)}</ul>
          : <p className="mt-1">아직 프로젝트가 없습니다.</p>}
      </Loadable>
    </div>
  );
}
