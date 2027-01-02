'use client';

import type { ProjectDetail, ProjectMember, Role, UpdateProjectBody } from '@ilgam/contract';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { Icon, StatusMark, TypeMark } from '@/components/marks';
import { ArchiveProject } from '@/components/project-archive';
import { SlackSettings } from '@/components/slack-settings';
import { useToast } from '@/components/toast';
import { ErrorText, Field, Loadable, MoreButton } from '@/components/ui';
import { api, fieldError } from '@/lib/api';
import { formatWhen } from '@/lib/dates';
import { useMe, useProject, usePurgeTask, useRestoreTask, useSave, useTrash, useUsers } from '@/lib/queries';

export default function ProjectSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const query = useProject(id);
  const project = query.data;
  const { data: me } = useMe();
  return (
    <Loadable query={query}>
      {project && (
        <>
          <div>
            <Link href={`/projects/${id}`} className="text-sm text-muted underline underline-offset-4">{project.name}</Link>
            <h1 className="title mt-1">{project.canManage ? '프로젝트 설정' : '멤버'}</h1>
          </div>
          {project.canManage && <InfoForm project={project} />}
          <Members project={project} />
          {project.canManage && <Options project={project} which="statuses" />}
          {project.canManage && <Options project={project} which="types" />}
          {project.canManage && <SlackSettings projectId={id} />}
          {project.canManage && <Trash projectId={id} />}
          {me?.isAdmin && <ArchiveProject project={project} />}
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
  const [key, setKey] = useState(project.key);
  const [description, setDescription] = useState(project.description);
  const [isPublic, setIsPublic] = useState(project.isPublic);
  const save = useSave((body: UpdateProjectBody) => api<ProjectDetail>(`/projects/${project.id}`, 'PATCH', body), 'projects', 'tasks');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      ...(name !== opened.name && { name }),
      ...(key.trim().toUpperCase() !== opened.key && { key }),
      ...(description !== opened.description && { description }),
      ...(isPublic !== opened.isPublic && { isPublic }),
    }, { onSuccess: (saved) => { setOpened({ ...opened, name, key: saved.key, description, isPublic }); setKey(saved.key); } });
  };
  return (
    <form onSubmit={submit} className="panel flex flex-col gap-4 p-4">
      <Field label="이름" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} error={fieldError(save.error, 'name')} />
      {me?.isAdmin && (
        <Field
          label="키" value={key} maxLength={10} className="field max-w-40 uppercase" autoCapitalize="characters" autoComplete="off" spellCheck={false}
          onChange={(e) => setKey(e.target.value)} error={fieldError(save.error, 'key')}
          hint={`업무 번호 앞에 붙습니다(예: ${opened.key}-12). 바꾸면 이 프로젝트의 모든 업무 번호가 새 키로 보입니다.`}
        />
      )}
      <div>
        <label htmlFor="description" className="mb-1 block text-sm font-medium">설명</label>
        <textarea id="description" className="field" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {me?.isAdmin && (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 accent-accent" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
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

/** 고치는 중에는 적은 글을, 아니면 저장된 이름을 보인다. 칸을 벗어나거나 Enter를 누르면 저장한다. */
function RenameInput({ value, label, save }: { value: string; label: string; save: (name: string) => void }) {
  const [draft, setDraft] = useState(value);
  const commit = () => {
    const name = draft.trim();
    if (name && name !== value) save(name);
    else setDraft(value);
  };
  return (
    <input
      aria-label={label} maxLength={20} className="h-9 min-w-0 flex-1 rounded-md border border-transparent px-2 font-medium hover:border-line focus:border-edge"
      value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) e.currentTarget.blur(); }}
    />
  );
}

/** 상태나 유형을 추가하고, 이름을 바꾸고, 제거한다. 기본으로 있는 것은 그대로 둔다. */
function Options({ project, which }: { project: ProjectDetail; which: 'statuses' | 'types' }) {
  const word = which === 'statuses' ? '상태' : '유형';
  const items = project[which];
  // 순서를 바꿀 수 있는 상태: 맨 앞의 할 일과 맨 뒤의 완료를 뺀 나머지
  const movable = which === 'statuses' ? items.filter((item) => item.kind !== 'todo' && item.kind !== 'done') : [];
  const base = `/projects/${project.id}/${which}`;
  const add = useSave((name: string) => api(base, 'POST', { name }), 'projects', 'tasks');
  const rename = useSave(({ id, name }: { id: string; name: string }) => api(`${base}/${id}`, 'PATCH', { name }), 'projects', 'tasks');
  const order = useSave((ids: string[]) => api<void>(`${base}/order`, 'PUT', { ids }), 'projects', 'tasks');
  const remove = useSave(({ id, moveTo }: { id: string; moveTo: string }) => api<void>(`${base}/${id}?moveTo=${moveTo}`, 'DELETE'), 'projects', 'tasks');
  const [name, setName] = useState('');
  // 제거하려고 고른 항목과, 남은 업무를 옮길 곳
  const [removing, setRemoving] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const busy = add.isPending || rename.isPending || order.isPending || remove.isPending;
  const shift = (id: string, by: number) => {
    const ids = movable.map((item) => item.id);
    const from = ids.indexOf(id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    order.mutate(ids);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) add.mutate(name, { onSuccess: () => setName('') });
  };
  const small = 'grid size-8 place-items-center rounded-md text-muted hover:bg-mist hover:text-ink';
  return (
    <section>
      <h2 className="heading mb-1.5">{word}</h2>
      <ul className="panel divide-y divide-line">
        {items.map((item) => {
          const at = movable.indexOf(item);
          const others = items.filter((other) => other.id !== item.id);
          return (
            <li key={item.id} className="px-3 py-1.5">
              <div className="flex min-h-9 items-center gap-2">
                {which === 'statuses' ? <StatusMark kind={item.kind as 'todo'} /> : <TypeMark name={item.name} />}
                {item.kind === 'custom'
                  ? <RenameInput key={item.name} value={item.name} label={`${item.name} 이름`} save={(next) => rename.mutate({ id: item.id, name: next })} />
                  : <><span className="px-2 font-medium">{item.name}</span><span className="flex-1 text-[13px] text-muted">기본</span></>}
                {at >= 0 && (
                  <>
                    <button type="button" className={small} aria-label={`${item.name} 앞으로`} disabled={busy || at === 0} onClick={() => shift(item.id, -1)}><Icon name="down" className="size-4 rotate-180" /></button>
                    <button type="button" className={small} aria-label={`${item.name} 뒤로`} disabled={busy || at === movable.length - 1} onClick={() => shift(item.id, 1)}><Icon name="down" /></button>
                  </>
                )}
                {item.kind === 'custom' && (
                  <button type="button" className="btn-text" aria-label={`${item.name} 제거`} disabled={busy} onClick={() => { setRemoving(item.id); setMoveTo(others[0]!.id); }}>제거</button>
                )}
              </div>
              {removing === item.id && (
                <div className="flex flex-wrap items-center gap-2 pt-1 pb-1.5 pl-6">
                  <label htmlFor={`move-${item.id}`} className="text-muted">이 {word}의 업무를 옮길 곳</label>
                  <select id={`move-${item.id}`} className="chip" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                    {others.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
                  </select>
                  <button type="button" className="btn" disabled={busy} onClick={() => remove.mutate({ id: item.id, moveTo }, { onSuccess: () => setRemoving(null) })}>제거</button>
                  <button type="button" className="btn-text" onClick={() => setRemoving(null)}>취소</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {which === 'statuses' && <p className="mt-1.5 text-[13px] text-muted">할 일은 맨 앞에, 완료는 맨 뒤에 고정됩니다. 나머지는 화살표로 순서를 바꿉니다.</p>}
      <form onSubmit={submit} className="mt-2 flex gap-2">
        <input className="field" aria-label={`새 ${word} 이름`} placeholder={`새 ${word} 이름`} maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn shrink-0" disabled={busy || !name.trim()}>추가</button>
      </form>
      <ErrorText error={add.error ?? rename.error ?? order.error ?? remove.error} />
    </section>
  );
}

function Trash({ projectId }: { projectId: string }) {
  const query = useTrash(projectId);
  const restore = useRestoreTask();
  const purge = usePurgeTask();
  const toast = useToast();
  const busy = restore.isPending || purge.isPending;
  return (
    <section>
      <h2 className="heading mb-1.5">휴지통</h2>
      <Loadable query={query}>
        {query.data?.length ? (
          <ul className="panel divide-y divide-line">
            {query.data.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="mr-2 text-sm text-muted tabular-nums">{task.key}</span><span className="font-medium">{task.title}</span>
                  <span className="block text-sm text-muted">{task.deletedBy?.name ?? '알 수 없는 사람'} 님이 {task.deletedAt && formatWhen(task.deletedAt)}에 삭제</span>
                </span>
                <button type="button" className="btn-text" aria-label={`${task.title} 되돌리기`} disabled={busy} onClick={() => restore.mutate(task.id, { onSuccess: () => toast('업무를 되돌렸습니다') })}>되돌리기</button>
                <button
                  type="button" className="btn-text" aria-label={`${task.title} 완전 삭제`} disabled={busy}
                  onClick={() => { if (confirm(`‘${task.title}’ 업무를 완전히 삭제할까요? 되돌릴 수 없습니다.`)) purge.mutate(task.id); }}
                >
                  완전 삭제
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted">휴지통이 비어 있습니다.</p>}
        <MoreButton query={query} />
      </Loadable>
      <ErrorText error={restore.error ?? purge.error} />
    </section>
  );
}

function Members({ project }: { project: ProjectDetail }) {
  const { data: me } = useMe();
  const { data: users } = useUsers(project.canManage);
  const [adding, setAdding] = useState('');
  const path = (userId: string) => `/projects/${project.id}/members/${userId}`;
  const put = useSave(({ userId, role }: { userId: string; role: Role }) => api<ProjectMember>(path(userId), 'PUT', { role }), 'projects', 'tasks');
  const remove = useSave((userId: string) => api<void>(path(userId), 'DELETE'), 'projects', 'tasks');
  // 관리자는 멤버가 되지 않는다.
  const candidates = users?.filter((u) => !u.isAdmin && !project.members.some((m) => m.id === u.id)) ?? [];
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (adding) put.mutate({ userId: adding, role: 'member' }, { onSuccess: () => setAdding('') });
  };
  return (
    <section>
      <h2 className="heading mb-1.5">멤버 {project.members.length}명</h2>
      <ul className="panel divide-y divide-line">
        {!project.members.length && <li className="px-3 py-2 text-muted">아직 멤버가 없습니다.{project.canManage && (users && !candidates.length ? ' 가입한 멤버가 없으니 설정에서 먼저 초대하세요.' : ' 멤버를 넣으면 담당자로 정할 수 있습니다.')}</li>}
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
