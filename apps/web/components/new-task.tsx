'use client';

import type { ProjectDetail } from '@ilgam/contract';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, type FormEvent, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { quickDues } from '@/lib/dates';
import { isComposingEnter } from '@/lib/ime';
import { isFloating, isTyping } from '@/lib/keys';
import { useBundles, useCreateTask, useEditableProjects, useMe, useProject } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { DateField } from './date-field';
import { Icon } from './marks';
import { Choose } from './popover';
import { useToast } from './toast';
import { ErrorText } from './ui';

const Context = createContext<() => void>(() => {});
/** 새 업무 창을 연다. */
export const useNewTask = () => useContext(Context);

/** 업무의 상세를 연다. 목록이 있는 화면이면 그 옆에, 아니면 업무 화면으로 간다. */
export function useOpenTask() {
  const router = useRouter();
  return useCallback((id: string) => {
    const { pathname, search } = window.location;
    if (!/^\/(search|projects\/[^/]+)?$/.test(pathname)) return router.push(`/tasks/${id}`);
    const params = new URLSearchParams(search);
    params.set('task', id);
    window.history.pushState(null, '', `${pathname}?${params}`);
  }, [router]);
}

/** 어느 화면에서나 N을 누르거나 버튼으로 새 업무 창을 연다. */
export function NewTaskProvider({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  // 열 때마다 지금 보는 프로젝트와 묶음에서 시작한다.
  const [opened, setOpened] = useState(0);
  const open = useCallback(() => {
    if (box.current?.open) return;
    setOpened((count) => count + 1);
    box.current?.showModal();
  }, []);
  const close = useCallback(() => box.current?.close(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 한글 자판에서는 같은 자리의 글자가 ㅜ로, 글자를 조합하는 중에는 Process로 온다.
      const isN = e.key === 'n' || e.key === 'N' || e.key === 'ㅜ' || (e.key === 'Process' && e.code === 'KeyN');
      if (!isN || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTyping(e.target) || isFloating()) return;
      e.preventDefault();
      open();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <Context value={open}>
      {children}
      <dialog
        ref={box} aria-labelledby="new-task" onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        className="m-auto w-[520px] max-w-[calc(100vw-32px)] rounded-[17px] bg-surface text-ink backdrop:bg-ink/40 max-md:mx-0 max-md:mt-auto max-md:mb-0 max-md:max-h-[92dvh] max-md:w-full max-md:max-w-none max-md:rounded-b-none"
      >
        <div className="px-5 pt-3.5 pb-[max(20px,env(safe-area-inset-bottom))] md:px-6 md:pt-4 md:pb-6">
          <div className="-mr-2 mb-1 flex items-center justify-between">
            <h2 id="new-task" className="text-[19px] font-semibold tracking-[-0.02em]">새 업무</h2>
            <button type="button" aria-label="닫기" className="icon-btn" onClick={close}><Icon name="close" className="size-5" /></button>
          </div>
          {opened > 0 && <Form key={opened} onDone={close} />}
        </div>
      </dialog>
    </Context>
  );
}

/** 등록하지 않고 닫은 제목. 잘못 닫아도 다시 열면 남아 있다. */
let unsent = '';

function Form({ onDone }: { onDone: () => void }) {
  const inPath = usePathname().match(/^\/projects\/([^/]+)/)?.[1];
  const inBundle = useSearchParams().get('bundle');
  const { editable, home } = useEditableProjects();
  const [chosen, setChosen] = useState<string>();
  const here = editable?.find((project) => project.id === inPath);
  const projectId = chosen ?? here?.id ?? home?.id;
  const { data: project } = useProject(projectId);
  if (!editable) return <p className="py-6 text-center text-muted">불러오는 중…</p>;
  if (!projectId) return <p className="pt-2 pb-4 text-muted">업무를 등록할 수 있는 프로젝트가 없습니다. 관리자에게 프로젝트에 넣어 달라고 요청하세요.</p>;
  return (
    <Fields
      project={project?.id === projectId ? project : undefined} projectId={projectId} name={editable.find((each) => each.id === projectId)?.name ?? ''}
      projects={editable} bundle={projectId === here?.id && inBundle !== 'none' ? inBundle : null} onProject={setChosen} onDone={onDone}
    />
  );
}

interface FieldsProps {
  project?: ProjectDetail; projectId: string; name: string; projects: { id: string; name: string }[];
  /** 지금 보고 있는 묶음 */
  bundle: string | null;
  onProject: (id: string) => void; onDone: () => void;
}

const MANY = 8;

function Fields({ project, projectId, name, projects, bundle, onProject, onDone }: FieldsProps) {
  const { data: me } = useMe();
  const { data: bundles } = useBundles(projectId);
  const today = useToday();
  const create = useCreateTask();
  const toast = useToast();
  const openTask = useOpenTask();
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(unsent);
  const [dueDate, setDueDate] = useState('');
  // undefined는 고르지 않음이다. 그러면 나에게, 내가 멤버가 아니면 담당자 없이 등록된다.
  const [assignee, setAssignee] = useState<{ project: string; id: string }>();
  const [type, setType] = useState<{ project: string; id: string }>();
  const [inBundle, setInBundle] = useState<{ project: string; id: string }>();
  useEffect(() => input.current?.focus(), []);
  // 담당자, 유형, 묶음은 프로젝트마다 다르다. 프로젝트를 바꾸면 고른 것을 쓰지 않는다.
  const of = (choice: { project: string; id: string } | undefined) => (choice?.project === projectId ? choice.id : undefined);
  const members = [...(project?.members ?? [])].sort((a, b) => Number(b.id === me?.id) - Number(a.id === me?.id));
  const who = of(assignee) ?? (members.some((member) => member.id === me?.id) ? me!.id : '');
  const typeId = of(type) ?? project?.types.find((each) => each.kind === 'other')?.id;
  const bundleId = of(inBundle) ?? (bundles?.items.some((each) => each.id === bundle) ? bundle! : '');
  const change = (value: string) => { unsent = value; setTitle(value); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current || !title.trim()) return;
    sending.current = true;
    try {
      const task = await create.mutateAsync({
        title, projectId, ...(of(type) && { typeId: of(type) }), ...(of(assignee) !== undefined && { assigneeId: of(assignee) || null }),
        ...(bundleId && { bundleId }), ...(dueDate && { dueDate }),
      });
      change('');
      onDone();
      toast(`‘${task.title}’ 업무를 등록했습니다`, { label: '보기', run: () => openTask(task.id) });
    } catch {
      // 오류는 create.error로 보여 준다.
    } finally {
      sending.current = false;
    }
  };
  const label = 'leading-[38px] text-muted md:leading-[30px]';
  const row = 'flex min-w-0 flex-wrap gap-1.5';
  const quick = quickDues(today);
  const people = [...members.map((member) => ({ value: member.id, label: member.id === me?.id ? `${member.name} (나)` : member.name })), { value: '', label: '담당자 없음' }];
  const down = <Icon name="down" />;
  return (
    <form onSubmit={submit}>
      <input
        ref={input} aria-label="제목" placeholder="무엇을 해야 하나요?" maxLength={200} autoComplete="off" enterKeyHint="done"
        className="mb-[18px] h-12 w-full border-b-2 border-line bg-transparent text-[18px] font-semibold tracking-[-0.02em] outline-none placeholder:font-medium focus:border-accent md:text-[17px]"
        value={title} onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => { if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault(); }}
      />
      <div className="mb-5 grid grid-cols-[64px_minmax(0,1fr)] gap-x-1.5 gap-y-2.5">
        <span className={label}>프로젝트</span>
        <div className={row}>
          <Choose buttonClass="chip" button={<><span className="truncate">{name}</span>{down}</>} value={projectId} options={projects.map((each) => ({ value: each.id, label: each.name }))} onChoose={onProject} />
          {!!bundles?.items.length && (
            <Choose
              buttonClass="chip" button={<><span className="max-w-48 truncate">{bundles.items.find((each) => each.id === bundleId)?.name ?? '묶음 없음'}</span>{down}</>} value={bundleId}
              options={[...bundles.items.map((each) => ({ value: each.id, label: each.name })), { value: '', label: '묶음 없음' }]} onChoose={(id) => setInBundle({ project: projectId, id })}
            />
          )}
        </div>
        <span className={label}>마감일</span>
        <div className={row}>
          {quick.map((day) => <button key={day.date} type="button" className="chip" aria-pressed={dueDate === day.date} onClick={() => setDueDate(dueDate === day.date ? '' : day.date)}>{day.label}</button>)}
          <DateField value={quick.some((day) => day.date === dueDate) ? '' : dueDate} empty="다른 날" onChange={setDueDate} />
        </div>
        <span className={label}>담당자</span>
        <div className={row}>
          {!project ? null : people.length <= MANY
            ? people.map((person) => <button key={person.value} type="button" className="chip" aria-pressed={who === person.value} onClick={() => setAssignee({ project: projectId, id: person.value })}>{person.label}</button>)
            : <Choose buttonClass="chip" button={<>{people.find((person) => person.value === who)?.label}{down}</>} value={who} options={people} onChoose={(id) => setAssignee({ project: projectId, id })} />}
        </div>
        <span className={label}>유형</span>
        <div className={row}>
          {!project ? null : project.types.length <= MANY
            ? project.types.map((each) => <button key={each.id} type="button" className="chip" aria-pressed={typeId === each.id} onClick={() => setType({ project: projectId, id: each.id })}>{each.name}</button>)
            : <Choose buttonClass="chip" button={<>{project.types.find((each) => each.id === typeId)?.name}{down}</>} value={typeId} options={project.types.map((each) => ({ value: each.id, label: each.name }))} onChoose={(id) => setType({ project: projectId, id })} />}
        </div>
      </div>
      {create.error && <div className="mb-3"><ErrorText error={create.error} /></div>}
      <button className="btn btn-main w-full max-md:min-h-[50px] md:min-h-[42px] md:text-[14.5px]" disabled={create.isPending || !title.trim()}>등록하기</button>
    </form>
  );
}
