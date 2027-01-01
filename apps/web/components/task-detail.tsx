'use client';

import type { Task } from '@ilgam/contract';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { daysLeft, formatDate, seoulDate } from '@/lib/dates';
import { isComposingEnter } from '@/lib/ime';
import { useBundles, useMe, useProject, useRemoveTask, useTask, useUpdateTask } from '@/lib/queries';
import { useDraft } from '@/lib/use-draft';
import { ActivityList } from './activity-list';
import { Comments } from './comments';
import { Files } from './files';
import { Markdown } from './markdown';
import { DateField } from './date-field';
import { Avatar, Icon, TypeMark } from './marks';
import { StatusRail } from './status';
import { useToast } from './toast';
import { OfflineNotice } from './offline';
import { ErrorText, Loadable } from './ui';

const TITLE = 'text-[22px] leading-[30px] font-extrabold tracking-[-0.03em]';
const SECTION = 'heading mt-5 mb-2 block border-t border-line pt-[18px]';

/** flush는 옆 창이 아니라 화면 본문에 놓을 때 쓴다. */
export function TaskDetail({ id, onClose, flush = false }: { id: string; onClose?: () => void; flush?: boolean }) {
  const query = useTask(id);
  const task = query.data;
  const client = useQueryClient();
  const router = useRouter();
  const [removed, setRemoved] = useState(false);
  const wasRemoved = useRef(false);
  // 지운 업무가 남아 있다가 뒤로 가기로 다시 보이지 않게, 화면이 닫힐 때 받아 둔 내용을 버린다.
  useEffect(() => () => { if (wasRemoved.current) client.removeQueries({ queryKey: ['tasks', 'detail', id] }); }, [client, id]);
  const onRemoved = () => {
    wasRemoved.current = true;
    setRemoved(true);
    if (onClose) onClose();
    else if (task) router.replace(`/projects/${task.project.id}`);
  };
  if (removed) return null;
  return (
    <>
      <div className={`sticky top-0 z-2 flex h-[52px] items-center gap-2 border-b border-line bg-surface text-muted ${flush ? '' : 'pr-3 pl-6'}`}>
        {task && <Link href={`/projects/${task.project.id}`} className="truncate hover:text-ink hover:underline">{task.project.name}</Link>}
        {task && <span className="shrink-0 font-semibold text-ink tabular-nums">{task.key}</span>}
        <div className="ml-auto flex shrink-0">
          {task?.canEdit && <TaskMenu task={task} onRemoved={onRemoved} />}
          {onClose && (
            <button type="button" aria-label="상세 닫기" className={HEAD_BUTTON} onClick={onClose}>
              <Icon name="close" className="size-[18px]" />
            </button>
          )}
        </div>
      </div>
      <div className={`pt-5 pb-10 ${flush ? '' : 'px-6'}`}>
        {/* 옆 창이 본문의 안내를 가린다. */}
        {!flush && <div className="mb-4 empty:hidden"><OfflineNotice /></div>}
        <Loadable query={query}>
          {task && (
            <>
              <Detail key={id} task={task} />
              <h2 className={SECTION}>파일{task.fileCount > 0 && <span className="ml-1.5 font-medium text-muted">{task.fileCount}</span>}</h2>
              <Files key={`files-${id}`} task={task} />
              <h2 className={SECTION}>댓글{task.commentCount > 0 && <span className="ml-1.5 font-medium text-muted">{task.commentCount}</span>}</h2>
              <Comments key={`comments-${id}`} task={task} />
              <h2 className={SECTION}>변경 이력</h2>
              <ActivityList path={`/tasks/${id}/activities`} />
            </>
          )}
        </Loadable>
      </div>
    </>
  );
}

const HEAD_BUTTON = 'grid size-[34px] place-items-center rounded-[5px] hover:bg-mist hover:text-ink';

function TaskMenu({ task, onRemoved }: { task: Task; onRemoved: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const client = useQueryClient();
  const remove = useRemoveTask();
  const toast = useToast();
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    // 메뉴만 닫고 상세 창은 그대로 두려고 먼저 받아서 멈춘다.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  const message = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
  // 이 메뉴는 삭제와 함께 사라지므로, 되돌리기는 화면에 매이지 않게 직접 요청한다.
  const undo = () => api<Task>(`/tasks/${task.id}/restore`, 'POST').then(
    () => {
      void client.invalidateQueries({ queryKey: ['tasks'] });
      void client.invalidateQueries({ queryKey: ['activities'] });
      toast('업무를 되돌렸습니다');
    },
    (error) => toast(message(error, '되돌리지 못했습니다.')),
  );
  const run = () => {
    setOpen(false);
    remove.mutate(task.id, {
      onSuccess: () => { onRemoved(); toast(`‘${task.title}’ 업무를 휴지통으로 옮겼습니다`, { label: '되돌리기', run: undo }); },
      onError: (error) => toast(message(error, '삭제하지 못했습니다.')),
    });
  };
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" aria-label="업무 메뉴" aria-haspopup="menu" aria-expanded={open} className={HEAD_BUTTON} disabled={remove.isPending} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className="size-[18px]"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-10 mt-1 min-w-[152px] rounded-[7px] border border-edge bg-surface p-[5px] text-ink shadow-lg">
          <button type="button" role="menuitem" autoFocus className="flex min-h-[34px] w-full items-center rounded px-2.5 font-medium hover:bg-now-soft" onClick={run}>업무 삭제</button>
        </div>
      )}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex md:contents">
    <dt className="flex min-h-[38px] w-14 shrink-0 items-center text-quiet md:w-auto">{label}</dt>
    <dd className="flex min-h-[38px] min-w-0 flex-wrap items-center font-semibold">{children}</dd>
  </div>
);
const Plain = ({ children, empty = false }: { children: ReactNode; empty?: boolean }) => (
  <span className={`px-2 ${empty ? 'font-normal text-quiet' : ''}`}>{children}</span>
);
const dateOf = (iso: string) => formatDate(seoulDate(new Date(iso)));

function Detail({ task }: { task: Task }) {
  const update = useUpdateTask(task.id);
  const { data: me } = useMe();
  const { data: project } = useProject(task.project.id);
  const { data: bundles } = useBundles(task.project.id);
  const { assignee, canEdit } = task;
  const pick = 'pick pl-1.5 font-semibold text-ink';
  return (
    <article>
      <TitleEditor task={task} save={(title) => update.mutateAsync({ title })} />
      <StatusRail task={task} className="mt-4 [&_button]:pl-3.5 [&>div]:h-10 [&>div]:text-sm" />
      <dl className="mt-3.5 md:grid md:grid-cols-[52px_minmax(0,1.3fr)_52px_minmax(0,1fr)]">
        <Row label="담당자">
          {assignee && <span className="ml-2"><Avatar name={assignee.name} mine={assignee.id === me?.id} /></span>}
          {canEdit ? (
            <select className={assignee ? pick : 'pick font-normal'} aria-label="담당자" value={assignee?.id ?? ''} onChange={(e) => update.mutate({ assigneeId: e.target.value || null })}>
              <option value="">없음</option>
              {assignee && !project?.members.some((m) => m.id === assignee.id) && (
                <option value={assignee.id}>{assignee.name}{assignee.isProjectMember ? '' : ' (빠진 멤버)'}</option>
              )}
              {project?.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          ) : <Plain empty={!assignee}>{assignee?.name ?? '없음'}</Plain>}
        </Row>
        <Row label="유형">
          <span className="ml-2"><TypeMark name={task.type.name} /></span>
          {canEdit ? (
            <select className={pick} aria-label="유형" value={task.type.id} onChange={(e) => update.mutate({ typeId: e.target.value })}>
              {(project?.types ?? [task.type]).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          ) : <Plain>{task.type.name}</Plain>}
        </Row>
        <Row label="마감일">
          {canEdit
            ? <DueDateEditor task={task} save={(dueDate) => update.mutateAsync({ dueDate })} />
            : <Plain empty={!task.dueDate}>{task.dueDate ? formatDate(task.dueDate) : '없음'}</Plain>}
        </Row>
        <Row label="시작일"><Plain empty={!task.startedAt}>{task.startedAt ? dateOf(task.startedAt) : '아직 시작 전'}</Plain></Row>
        <Row label="묶음">
          {canEdit ? (
            <select className={task.bundle ? 'pick font-semibold text-ink' : 'pick font-normal'} aria-label="묶음" value={task.bundle?.id ?? ''} onChange={(e) => update.mutate({ bundleId: e.target.value || null })}>
              <option value="">없음</option>
              {(bundles?.items ?? (task.bundle ? [task.bundle] : [])).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          ) : <Plain empty={!task.bundle}>{task.bundle?.name ?? '없음'}</Plain>}
        </Row>
        {task.completedAt && <Row label="완료일"><Plain>{dateOf(task.completedAt)}</Plain></Row>}
      </dl>
      <DescriptionEditor task={task} save={(description) => update.mutateAsync({ description })} />
      <ErrorText error={update.error} />
    </article>
  );
}

function TitleEditor({ task, save }: { task: Task; save: (title: string) => Promise<unknown> }) {
  const title = useDraft({ saved: task.title, save, isValid: (value) => value.trim() !== '' });
  if (!task.canEdit) return <h1 className={TITLE}>{task.title}</h1>;
  return (
    <>
      <h1 className="sr-only">{task.title}</h1>
      <input
        className={`${TITLE} -mx-2 -my-px block w-[calc(100%+1rem)] rounded-[5px] border border-transparent px-[7px] hover:border-line focus:border-edge`} aria-label="제목" maxLength={200} value={title.value}
        onChange={(e) => title.change(e.target.value)} onBlur={title.leave}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.currentTarget.blur();
        }}
      />
    </>
  );
}

function DueDateEditor({ task, save }: { task: Task; save: (dueDate: string | null) => Promise<unknown> }) {
  const date = useDraft({ saved: task.dueDate ?? '', save: (next) => save(next || null), isValid: () => true });
  const late = !task.completedAt && date.value !== '' && date.value < seoulDate();
  return (
    // 자리가 좁아, 마우스를 쓰는 화면에서는 지우기 버튼을 올렸을 때만 오른쪽 끝에 보인다.
    <span className="group/due relative flex min-w-0 flex-1 flex-wrap items-center">
      <DateField
        value={date.value} empty="없음" late={late} icon={false} onChange={(value) => { date.change(value); date.leave(); }}
        clearClass="[@media(hover:hover)]:md:absolute [@media(hover:hover)]:md:right-0 [@media(hover:hover)]:md:bg-surface [@media(hover:hover)]:md:opacity-0 [@media(hover:hover)]:md:group-hover/due:opacity-100 [@media(hover:hover)]:md:focus-visible:opacity-100"
      />
      {late && <span className="font-bold whitespace-nowrap text-late">{daysLeft(date.value)}</span>}
    </span>
  );
}

function DescriptionEditor({ task, save }: { task: Task; save: (description: string) => Promise<unknown> }) {
  // 옆의 다른 업무를 누르거나 창을 닫아도 쓰던 글이 사라지지 않게, 칸을 벗어날 때 저장한다.
  const description = useDraft({ saved: task.description, save, isValid: () => true });
  const [editing, setEditing] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const pressing = useRef(false);
  const leaving = useRef(false);
  // 누른 자리를 알 수 없어 글 끝에서 이어 쓰게 한다.
  useEffect(() => {
    const end = area.current?.value.length ?? 0;
    if (editing) area.current?.setSelectionRange(end, end);
  }, [editing]);
  // 보기와 입력 칸은 높이가 달라서, 누르는 도중에 바꾸면 아래에 있던 단추가 밀려 눌리지 않는다. 누르기가 끝난 다음에 보기로 바꾼다.
  const show = () => setTimeout(() => { if (document.activeElement !== area.current) setEditing(false); });
  useEffect(() => {
    if (!editing) return;
    const track = (e: Event) => {
      pressing.current = e.type === 'pointerdown';
      if (!pressing.current && leaving.current) {
        leaving.current = false;
        show();
      }
    };
    const types = ['pointerdown', 'pointerup', 'pointercancel'];
    for (const type of types) document.addEventListener(type, track, true);
    return () => {
      for (const type of types) document.removeEventListener(type, track, true);
      pressing.current = false;
      leaving.current = false;
    };
  }, [editing]);
  const text = 'text-base leading-6 md:text-[15px]';
  // 보기와 입력 칸의 글이 같은 자리에 놓이게 같은 틀을 쓴다.
  const box = '-mx-2 -my-1 min-h-14 w-[calc(100%+1rem)] rounded-[5px] border border-transparent px-[7px] py-[3px] hover:border-line';
  if (!task.canEdit) {
    return (
      <>
        <h2 className={SECTION}>설명</h2>
        {task.description ? <Markdown>{task.description}</Markdown> : <p className={`${text} text-quiet`}>적어 둔 설명이 없습니다.</p>}
      </>
    );
  }
  return (
    <>
      <div className="relative">
        <h2 className={SECTION}>설명</h2>
        {/* 글 안의 링크에도 키보드로 갈 수 있게 글 자체에는 초점을 주지 않고, 초점을 받을 때만 보이는 버튼을 둔다. 화면 낭독기가 누를 수 있게 누르기는 막지 않는다. */}
        {!editing && (
          <button type="button" className="absolute right-0 bottom-1 h-7 cursor-default rounded-[5px] bg-surface px-2 text-[13px] font-medium opacity-0 focus-visible:opacity-100" onClick={() => setEditing(true)}>
            설명 고치기
          </button>
        )}
      </div>
      {editing ? (
        <textarea
          ref={area} autoFocus aria-label="설명" maxLength={20000} placeholder="설명을 적으세요. 칸을 벗어나면 저장됩니다."
          className={`${text} ${box} block field-sizing-content resize-none placeholder:text-quiet focus:border-edge`}
          value={description.value} onChange={(e) => description.change(e.target.value)}
          // 다른 창에 다녀올 때는 쓰던 자리에서 이어 쓰게 입력 칸을 그대로 둔다.
          onBlur={() => {
            description.leave();
            if (!document.hasFocus()) return;
            if (pressing.current) leaving.current = true;
            else show();
          }}
        />
      ) : (
        <div
          className={`${box} cursor-text`}
          // 링크를 열거나 글자를 끌어 고를 때는 입력 칸으로 바꾸지 않는다.
          onClick={(e) => { if (!(e.target as Element).closest('a, input') && !window.getSelection()?.toString()) setEditing(true); }}
        >
          {description.value ? <Markdown>{description.value}</Markdown> : <p className={`${text} text-quiet`}>설명을 적으세요. 칸을 벗어나면 저장됩니다.</p>}
        </div>
      )}
    </>
  );
}
