'use client';

import type { Task } from '@ilgam/contract';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { isComposingEnter } from '@/lib/ime';
import { useCreateTask, useMe, useProject, useProjects } from '@/lib/queries';
import { DateField } from './date-field';
import { Icon } from './marks';
import { ErrorText } from './ui';

export function QuickAdd({ projectId: fixedProjectId }: { projectId?: string }) {
  const { data: me } = useMe();
  const { data: projects } = useProjects();
  const create = useCreateTask();
  const path = usePathname();
  const titleInput = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const [title, setTitle] = useState('');
  const [chosenProject, setChosenProject] = useState<string>();
  const [typeId, setTypeId] = useState('');
  // undefined는 고르지 않음, 빈 문자열은 "담당자 없음"이다.
  const [assigneeId, setAssigneeId] = useState<string>();
  const [dueDate, setDueDate] = useState('');
  const [added, setAdded] = useState<Task>();

  const editable = projects?.filter((p) => p.canEdit) ?? [];
  const isEditable = (id: string | null | undefined) => editable.some((p) => p.id === id);
  // 목록을 아직 못 읽었어도 프로젝트 화면에서는 반드시 그 프로젝트에 등록한다.
  const projectId = chosenProject ?? fixedProjectId ?? (isEditable(me?.lastProjectId) ? me!.lastProjectId! : editable[0]?.id);
  const { data: project } = useProject(projectId);

  if (projects && !editable.length && !fixedProjectId) {
    return <p className="panel p-4 text-muted">업무를 등록할 수 있는 프로젝트가 없습니다. 관리자에게 프로젝트에 넣어 달라고 요청하세요.</p>;
  }

  const defaultAssignee = project?.members.some((m) => m.id === me?.id) ? me!.id : '';
  const chooseProject = (id: string) => {
    setChosenProject(id);
    setTypeId('');
    setAssigneeId(undefined);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current || !title.trim()) return;
    sending.current = true;
    try {
      const task = await create.mutateAsync({
        title,
        projectId,
        ...(typeId && { typeId }),
        ...(assigneeId !== undefined && { assigneeId: assigneeId || null }),
        ...(dueDate && { dueDate }),
      });
      setAdded(task);
      // 응답을 기다리는 동안 다음 업무를 적기 시작했으면 지우지 않는다.
      setTitle((current) => (current === title ? '' : current));
      setTypeId('');
      setAssigneeId(undefined);
      setDueDate('');
      titleInput.current?.focus();
    } catch {
      // 오류는 create.error로 보여 준다.
    } finally {
      sending.current = false;
    }
  };

  return (
    <form onSubmit={submit} className="@container">
      <div className="flex min-h-[52px] flex-wrap items-center gap-x-1 rounded-[7px] border-[1.5px] border-accent py-1 pr-2 focus-within:ring-3 focus-within:ring-now-soft @4xl:flex-nowrap @4xl:py-0">
        <label className="flex min-w-0 flex-1 basis-60 items-center">
          <span className="flex shrink-0 items-center gap-[9px] pr-[18px] pl-3.5 font-bold"><Icon name="plus" /><span className="hidden @xl:inline">새 업무</span></span>
          <input
            ref={titleInput} className="h-10 w-full min-w-0 text-base font-medium outline-none placeholder:font-normal placeholder:text-quiet" aria-label="업무 제목" placeholder="제목만 적고 Enter를 누르세요" maxLength={200} enterKeyHint="done"
            value={title} onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => { if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault(); }}
          />
        </label>
        <button className="ml-2 h-10 shrink-0 rounded-[5px] bg-accent px-4 font-bold text-white hover:bg-done md:h-[34px] @4xl:order-last" disabled={create.isPending}>등록</button>
        <div className="flex basis-full flex-wrap items-center pl-1.5 text-muted @4xl:basis-auto @4xl:flex-nowrap @4xl:pl-0">
          <select className="pick" aria-label="프로젝트" value={projectId ?? ''} onChange={(e) => chooseProject(e.target.value)}>
            {projectId && !isEditable(projectId) && <option value={projectId}>{project?.name ?? '…'}</option>}
            {editable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select
            className="pick" aria-label="유형" value={typeId || (project?.types.find((t) => t.kind === 'other')?.id ?? '')}
            onChange={(e) => setTypeId(e.target.value)}
          >
            {project?.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select className="pick" aria-label="담당자" value={assigneeId ?? defaultAssignee} onChange={(e) => setAssigneeId(e.target.value)}>
            <option value="">담당자 없음</option>
            {project?.members.map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === me?.id ? ' (나)' : ''}</option>)}
          </select>
          <DateField value={dueDate} empty="마감일" onChange={setDueDate} />
        </div>
      </div>
      <div aria-live="polite">
        {create.error
          ? <div className="mt-2"><ErrorText error={create.error} /></div>
          : added && <p className="mt-2 px-3.5">등록했습니다: <Link href={`${path}?task=${added.id}`} scroll={false} className="font-semibold underline underline-offset-4">{added.title}</Link></p>}
      </div>
    </form>
  );
}
