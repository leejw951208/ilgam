'use client';

import type { Holiday, LinkCreated, Me } from '@ilgam/contract';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ActivityList } from '@/components/activity-list';
import { ApiTokens } from '@/components/api-tokens';
import { DateField } from '@/components/date-field';
import { MemberProjects } from '@/components/member-projects';
import { PushSettings } from '@/components/push-settings';
import { ErrorText, Field, LinkBox, Loadable } from '@/components/ui';
import { ApiError, api, fieldError } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/dates';
import { disablePush } from '@/lib/push';
import { useHolidays, useInvites, useMe, useProjects, useSave, useUsers } from '@/lib/queries';
import { unsent } from '@/lib/unsent';

export default function SettingsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  return (
    <>
      <h1 className="title">설정</h1>
      <Account me={me} />
      <PushSettings me={me} />
      <ApiTokens />
      {me.isAdmin && (
        <>
          <Invites />
          <Users me={me} />
          <Holidays />
          <section>
            <h2 className="heading mb-1.5">전체 설정 이력</h2>
            <ActivityList path="/activities" />
          </section>
        </>
      )}
    </>
  );
}

function Account({ me }: { me: Me }) {
  const client = useQueryClient();
  const router = useRouter();
  const [name, setName] = useState(me.name);
  const save = useSave((body: { name: string }) => api<Me>('/me', 'PATCH', body), 'me', 'users', 'projects', 'tasks');
  const [logoutError, setLogoutError] = useState<unknown>();
  const logout = async () => {
    try {
      // 로그아웃한 기기로 알림이 가지 않게 먼저 끈다.
      await disablePush().catch(() => {});
      await api('/auth/logout', 'POST');
    } catch (error) {
      // 이미 끊긴 세션이 아니면 로그아웃되지 않은 것이다.
      if (!(error instanceof ApiError && error.status === 401)) return setLogoutError(error);
    }
    router.replace('/login');
    client.clear();
    unsent.clear();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name });
  };
  return (
    <section className="panel flex flex-col gap-4 p-4">
      <form onSubmit={submit} className="flex items-end gap-2">
        <div className="flex-1"><Field label="내 이름" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} error={fieldError(save.error, 'name')} /></div>
        <button className="btn shrink-0" disabled={save.isPending || !name.trim() || name.trim() === me.name}>저장</button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-muted">아이디 {me.loginId}</span>
        <Link href="/password" className="btn">비밀번호 변경</Link>
        <button type="button" className="btn" onClick={logout}>로그아웃</button>
      </div>
      <ErrorText error={logoutError} />
    </section>
  );
}

function Invites() {
  const projects = useProjects();
  const invites = useInvites();
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const create = useSave((ids: string[]) => api<LinkCreated>('/invites', 'POST', { projectIds: ids }), 'invites');
  const cancel = useSave((id: string) => api<void>(`/invites/${id}`, 'DELETE'), 'invites');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(projectIds, { onSuccess: () => setProjectIds([]) });
  };
  return (
    <section>
      <h2 className="heading mb-1.5">멤버 초대</h2>
      <div className="panel flex flex-col gap-3 p-4">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <fieldset>
            <legend className="mb-1 text-sm font-medium">들어갈 프로젝트</legend>
            <Loadable query={projects}>{projects.data?.map((p) => (
              <label key={p.id} className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox" className="size-5 accent-accent" checked={projectIds.includes(p.id)}
                  onChange={(e) => setProjectIds(e.target.checked ? [...projectIds, p.id] : projectIds.filter((id) => id !== p.id))}
                />
                {p.name}
              </label>
            ))}</Loadable>
          </fieldset>
          <button className="btn self-start" disabled={create.isPending || !projects.data}>초대 링크 만들기</button>
        </form>
        <ErrorText error={create.error ?? cancel.error ?? invites.error} />
        {create.data && <LinkBox key={create.data.url} url={create.data.url} note="이 링크는 지금만 볼 수 있습니다. 복사해서 초대할 사람에게 직접 보내세요. 7일 동안 한 번 쓸 수 있습니다." />}
        {!!invites.data?.length && (
          <ul className="divide-y divide-line border-t border-line">
            {invites.data.map((invite) => (
              <li key={invite.id} className="flex items-center gap-2 py-2">
                <span className="flex-1 text-sm">
                  {invite.projects.map((p) => p.name).join(', ') || '프로젝트 없음'}
                  <span className="block text-muted">{formatDateTime(invite.expiresAt)}까지</span>
                </span>
                <button type="button" className="btn-text" disabled={cancel.isPending} onClick={() => cancel.mutate(invite.id)}>취소</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Users({ me }: { me: Me }) {
  const users = useUsers(true);
  const reset = useSave((id: string) => api<LinkCreated>(`/users/${id}/reset-link`, 'POST'));
  const remove = useSave((id: string) => api<void>(`/users/${id}`, 'DELETE'), 'users', 'projects', 'tasks');
  // 프로젝트와 역할을 펼쳐 둔 멤버
  const [open, setOpen] = useState<string>();
  return (
    <section>
      <h2 className="heading mb-1.5">전체 멤버</h2>
      <Loadable query={users}>
        <ul className="panel divide-y divide-line">
          {users.data?.map((u) => (
            <li key={u.id} className="px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{u.name} <span className="text-sm text-muted">{u.loginId}{u.isAdmin ? ', 관리자' : ''}</span></span>
                {/* 관리자는 모든 프로젝트를 관리하고 멤버가 되지 않으므로 정할 것이 없다. */}
                {!u.isAdmin && <button type="button" className="btn-text" aria-expanded={open === u.id} aria-label={`${u.name} 프로젝트와 역할`} onClick={() => setOpen(open === u.id ? undefined : u.id)}>프로젝트·역할</button>}
                {u.id !== me.id && (
                  <>
                    <button type="button" className="btn-text" aria-label={`${u.name} 비밀번호 재설정 링크`} disabled={reset.isPending} onClick={() => reset.mutate(u.id)}>재설정 링크</button>
                    <button
                      type="button" className="btn-text" aria-label={`${u.name} 내보내기`} disabled={remove.isPending}
                      onClick={() => { if (confirm(`${u.name} 님을 내보낼까요? 더는 로그인할 수 없고, 되돌릴 수 없습니다.`)) remove.mutate(u.id); }}
                    >
                      내보내기
                    </button>
                  </>
                )}
              </div>
              {open === u.id && <MemberProjects user={u} />}
              {reset.data && reset.variables === u.id && (
                <div className="mt-2"><LinkBox key={reset.data.url} url={reset.data.url} note={`이 링크는 지금만 볼 수 있습니다. 복사해서 ${u.name} 님에게 직접 보내세요. 24시간 동안 한 번 쓸 수 있습니다.`} /></div>
              )}
            </li>
          ))}
        </ul>
      </Loadable>
      <ErrorText error={reset.error ?? remove.error} />
    </section>
  );
}

/** 정해진 공휴일은 앱에 담겨 있고, 새로 지정된 임시공휴일만 여기서 더한다. */
function Holidays() {
  const holidays = useHolidays();
  const [date, setDate] = useState('');
  const [name, setName] = useState('임시공휴일');
  const add = useSave((body: { date: string; name: string }) => api<Holiday>('/holidays', 'POST', body), 'holidays');
  const remove = useSave((id: string) => api<void>(`/holidays/${id}`, 'DELETE'), 'holidays');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (date && name.trim()) add.mutate({ date, name }, { onSuccess: () => { setDate(''); setName('임시공휴일'); } });
  };
  return (
    <section>
      <h2 className="heading mb-1.5">임시공휴일</h2>
      <div className="panel flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">정해진 공휴일은 이미 달력에 들어 있습니다. 새로 지정된 날만 추가하세요.</p>
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-edge py-0.5"><DateField value={date} empty="날짜 고르기" label="날짜" onChange={setDate} /></span>
          <input className="field min-w-0 flex-1 basis-40" aria-label="공휴일 이름" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn shrink-0" disabled={add.isPending || !date || !name.trim()}>추가</button>
        </form>
        <ErrorText error={add.error ?? remove.error ?? holidays.error} />
        {!!holidays.data?.length && (
          <ul className="divide-y divide-line border-t border-line">
            {holidays.data.map((holiday) => (
              <li key={holiday.id} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">{formatDate(holiday.date)} <span className="text-muted">{holiday.name}</span></span>
                <button type="button" className="btn-text" aria-label={`${formatDate(holiday.date)} ${holiday.name} 지우기`} disabled={remove.isPending} onClick={() => remove.mutate(holiday.id)}>지우기</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
