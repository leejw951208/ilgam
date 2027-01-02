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
import { useToday } from '@/lib/use-today';
import { ActivityList } from './activity-list';
import { messageOf, pendingPatch, told, useChangeTasks } from './change';
import { Comments } from './comments';
import { DatePick, useHolidayName } from './date-field';
import { Files } from './files';
import { Markdown } from './markdown';
import { Avatar, Icon, NoFace, TypeMark } from './marks';
import { OfflineNotice } from './offline';
import { Choose, Popover } from './popover';
import { NextStep, StatusSteps } from './status';
import { useToast } from './toast';
import { ErrorText, Loadable } from './ui';

const TITLE = 'text-[22px] leading-[1.35] font-semibold tracking-[-0.02em] md:text-[19px]';
const SECTION = 'mt-6 mb-1.5 block text-base font-semibold md:text-sm';

/** flush는 옆 창이 아니라 화면 본문에 놓을 때 쓴다. */
export function TaskDetail({ id, onClose, flush = false }: { id: string; onClose?: () => void; flush?: boolean }) {
  const query = useTask(id);
  const task = query.data;
  const client = useQueryClient();
  const router = useRouter();
  // 지운 업무의 번호. 옆 창은 다른 업무로 바뀌어도 그대로 쓰이므로 어느 업무인지 적어 둔다.
  const [removed, setRemoved] = useState<string>();
  const trash = useRef<string[]>([]);
  // 지운 업무가 남아 있다가 뒤로 가기로 다시 보이지 않게, 화면이 닫힐 때 받아 둔 내용을 버린다.
  useEffect(() => () => { for (const gone of trash.current) client.removeQueries({ queryKey: ['tasks', 'detail', gone] }); }, [client]);
  const onRemoved = () => {
    trash.current.push(id);
    setRemoved(id);
    if (onClose) onClose();
    else if (task) router.replace(`/projects/${task.project.id}`);
  };
  if (removed === id) return null;
  return (
    <>
      <div className={`flex shrink-0 items-center gap-1 text-muted max-md:pt-[env(safe-area-inset-top)] ${flush ? 'h-11' : 'h-[calc(56px+env(safe-area-inset-top))] border-b border-line pr-2 pl-2 md:h-14 md:pr-2.5 md:pl-5'}`}>
        {onClose && <button type="button" aria-label="뒤로" className="icon-btn md:hidden" onClick={onClose}><Icon name="back" className="size-[25px]" /></button>}
        {task && <p className="flex min-w-0 flex-1 gap-2"><span className="shrink-0">{task.key}</span><Link href={`/projects/${task.project.id}`} className="truncate hover:text-ink hover:underline">{task.project.name}</Link></p>}
        {task?.canEdit && <TaskMenu task={task} onRemoved={onRemoved} />}
        {onClose && <button type="button" aria-label="상세 닫기" className="icon-btn ml-auto max-md:hidden" onClick={onClose}><Icon name="close" className="size-[19px]" /></button>}
      </div>
      {/* 다른 업무로 바꾸면 처음부터 보이게 새로 그린다. */}
      <div key={id} className={flush ? 'pb-4' : 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-[18px] pt-4 pb-8 md:px-5'}>
        {/* 겹쳐 뜬 상세는 본문의 안내를 가린다. */}
        {!flush && <div className="mb-3 empty:hidden trio:hidden"><OfflineNotice /></div>}
        <Loadable query={query}>
          {task && (
            <>
              <Detail task={task} next={flush} />
              <h2 className={SECTION}>파일{task.fileCount > 0 && <span className="ml-1.5 font-medium text-muted">{task.fileCount}</span>}</h2>
              <Files task={task} />
              <h2 className={SECTION}>댓글{task.commentCount > 0 && <span className="ml-1.5 font-medium text-muted">{task.commentCount}</span>}</h2>
              <Comments task={task} />
              <h2 className={SECTION}>변경 이력</h2>
              <ActivityList path={`/tasks/${id}/activities`} />
            </>
          )}
        </Loadable>
      </div>
      {!flush && task?.canEdit && <div key={`next-${id}`} className="shrink-0 border-t border-line px-4 pt-2.5 pb-[max(16px,env(safe-area-inset-bottom))] md:px-5 md:pb-3.5"><NextStep task={task} /></div>}
    </>
  );
}

function TaskMenu({ task, onRemoved }: { task: Task; onRemoved: () => void }) {
  const client = useQueryClient();
  const remove = useRemoveTask();
  const toast = useToast();
  // 이 메뉴는 삭제와 함께 사라지므로, 되돌리기는 화면에 매이지 않게 직접 요청한다.
  const undo = () => api<Task>(`/tasks/${task.id}/restore`, 'POST').then(
    () => {
      void client.invalidateQueries({ queryKey: ['tasks'] });
      void client.invalidateQueries({ queryKey: ['activities'] });
      toast('업무를 되돌렸습니다');
    },
    (error) => toast(messageOf(error, '되돌리지 못했습니다.')),
  );
  const run = () =>
    remove.mutate(task.id, {
      onSuccess: () => { onRemoved(); toast(`‘${task.title}’ 업무를 휴지통으로 옮겼습니다`, { label: '되돌리기', run: () => void undo() }); },
      onError: (error) => toast(messageOf(error, '삭제하지 못했습니다.')),
    });
  return (
    <Popover label="업무 메뉴" align="right" className="ml-auto shrink-0" buttonClass="icon-btn" button={<Icon name="more" className="size-5" />} disabled={remove.isPending}>
      {(close) => <button type="button" role="menuitem" className="item" onClick={() => { close(); run(); }}>업무 삭제</button>}
    </Popover>
  );
}

const ROW = 'grid min-h-[42px] w-full grid-cols-[72px_minmax(0,1fr)_auto] items-center rounded-[7px] px-2.5 text-left text-muted md:min-h-[33px]';
const PICK = `${ROW} hover:bg-mist aria-expanded:bg-mist`;
const Value = ({ children }: { children: ReactNode }) => <span className="flex min-w-0 items-center gap-[7px] font-semibold text-ink">{children}</span>;
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className={ROW}><span>{label}</span><Value>{children}</Value></div>;
const dateOf = (iso: string) => formatDate(seoulDate(new Date(iso)));
const NONE = '';

/** 누르면 그 자리에서 고쳐지는 값들. 고칠 수 없으면 값만 보인다. */
function Detail({ task, next }: { task: Task; next: boolean }) {
  const update = useUpdateTask(task.id);
  const { data: me } = useMe();
  const { data: project } = useProject(task.project.id);
  const { data: bundles } = useBundles(task.project.id);
  const today = useToday();
  const who = useChangeTasks();
  const due = useChangeTasks();
  const belong = useChangeTasks();
  const { assignee, canEdit } = task;
  const down = <Icon name="down" className="size-4 text-edge" />;

  const people = [
    ...(assignee && !project?.members.some((member) => member.id === assignee.id) ? [{ id: assignee.id, name: assignee.name + (assignee.isProjectMember ? '' : ' (빠진 멤버)') }] : []),
    ...(project?.members ?? []),
  ];
  // 저장하는 동안에도 고른 값을 바로 보인다.
  const whoPatch = pendingPatch(who);
  const person = people.find((each) => each.id === (whoPatch ? whoPatch.assigneeId : assignee?.id));
  const duePatch = pendingPatch(due);
  const dueDate = (duePatch ? duePatch.dueDate : task.dueDate) ?? '';
  const late = !task.completedAt && dueDate !== '' && dueDate < today;
  const holiday = useHolidayName(dueDate);
  const typeId = (update.isPending && update.variables.typeId) || task.type.id;
  const type = project?.types.find((each) => each.id === typeId) ?? task.type;
  const belongPatch = pendingPatch(belong);
  const bundleId = (belongPatch ? belongPatch.bundleId : task.bundle?.id) ?? null;
  const bundle = bundles?.items.find((each) => each.id === bundleId) ?? (bundleId ? task.bundle : null);

  const face = (each?: { id: string; name: string }) => (each ? <><Avatar name={each.name} mine={each.id === me?.id} /><span className="truncate">{each.name}</span></> : <><NoFace />담당자 없음</>);
  const dueValue = dueDate
    ? <>{formatDate(dueDate, today)}{!task.completedAt && <span className={late ? 'font-bold text-late' : dueDate === today ? 'font-bold' : 'font-medium text-muted'}>{daysLeft(dueDate, today)}</span>}{holiday && <span className="truncate font-medium text-muted">{holiday}</span>}</>
    : '없음';
  const typeValue = <><TypeMark name={type.name} /><span className="truncate">{type.name}</span></>;
  const bundleValue = <span className="truncate">{bundle?.name ?? '없음'}</span>;
  return (
    <article>
      <TitleEditor task={task} save={(title) => update.mutateAsync({ title })} />
      <div className="mt-3"><StatusSteps task={task} /></div>
      <div className="-mx-2.5 mt-3 border-y border-line py-[5px]">
        {canEdit ? (
          <>
            <Choose
              label={`담당자: ${person?.name ?? '없음'}`} buttonClass={PICK} disabled={who.isPending} button={<><span>담당자</span><Value>{face(person)}</Value>{down}</>} value={person?.id ?? NONE}
              options={[...people.map((each) => ({ value: each.id, label: face(each) })), { value: NONE, label: face() }]}
              onChoose={(id) => who.mutate({ tasks: [task], set: { assigneeId: id || null }, message: told([task], '담당자를', people.find((each) => each.id === id)?.name ?? null) })}
            />
            <DatePick
              value={dueDate} quick removable buttonClass={PICK} disabled={due.isPending} button={<><span>마감일</span><Value>{dueValue}</Value>{down}</>}
              onChange={(date) => { if (date !== dueDate) due.mutate({ tasks: [task], set: { dueDate: date || null }, message: told([task], '마감일을', date ? formatDate(date, today) : null) }); }}
            />
            <Choose
              label={`묶음: ${bundle?.name ?? '없음'}`} buttonClass={PICK} disabled={belong.isPending} button={<><span>묶음</span><Value>{bundleValue}</Value>{down}</>} value={bundleId ?? NONE}
              options={[...(bundles?.items ?? []).map((each) => ({ value: each.id, label: each.name })), { value: NONE, label: '묶음 없음' }]} onChoose={(id) => belong.mutate({ tasks: [task], set: { bundleId: id || null }, message: told([task], '묶음을', bundles?.items.find((each) => each.id === id)?.name ?? null) })}
            />
            <Choose
              label={`유형: ${type.name}`} buttonClass={PICK} button={<><span>유형</span><Value>{typeValue}</Value>{down}</>} value={type.id}
              options={(project?.types ?? [task.type]).map((each) => ({ value: each.id, label: <><TypeMark name={each.name} />{each.name}</> }))} onChoose={(id) => update.mutate({ typeId: id })}
            />
          </>
        ) : (
          <>
            <Row label="담당자">{face(person)}</Row>
            <Row label="마감일">{dueValue}</Row>
            <Row label="묶음">{bundleValue}</Row>
            <Row label="유형">{typeValue}</Row>
          </>
        )}
        {task.startedAt && <Row label="시작일">{dateOf(task.startedAt)}</Row>}
        {task.completedAt && <Row label="완료일">{dateOf(task.completedAt)}</Row>}
      </div>
      {next && <div className="mt-3"><NextStep task={task} /></div>}
      <DescriptionEditor task={task} save={(description) => update.mutateAsync({ description })} />
      <ErrorText error={update.error} />
    </article>
  );
}

/** 다른 업무로 옮겨 간 뒤에 저장에 실패했음을 알린다. */
function useLost(task: Task, what: string) {
  const toast = useToast();
  const router = useRouter();
  return () => toast(`‘${task.title}’ ${what} 저장하지 못했습니다. 쓰던 글은 남아 있습니다.`, { label: '열기', run: () => router.push(`/tasks/${task.id}`) });
}

/** 지난번에 저장하지 못한 글임을 보이고 다시 저장하게 한다. */
const Unsaved = ({ draft }: { draft: ReturnType<typeof useDraft> }) => draft.kept && (
  <p role="status" className="mt-1 flex items-center gap-2 text-[13px] text-late">아직 저장하지 못한 글입니다.<button type="button" className="btn-text" onClick={draft.leave}>다시 저장</button></p>
);

function TitleEditor({ task, save }: { task: Task; save: (title: string) => Promise<unknown> }) {
  const onLost = useLost(task, '제목을');
  const title = useDraft({ name: `title ${task.id}`, saved: task.title, save, isValid: (value) => value.trim() !== '', onLost });
  if (!task.canEdit) return <h1 className={TITLE}>{task.title}</h1>;
  return (
    <>
      <h1 className="sr-only">{task.title}</h1>
      {/* 긴 제목도 다 보이게 여러 줄로 늘어난다. 줄바꿈은 넣지 않는다. */}
      <textarea
        className={`${TITLE} -mx-2 -my-px block field-sizing-content w-[calc(100%+1rem)] resize-none rounded-[7px] border border-transparent px-[7px] hover:border-line focus:border-edge`} rows={1} aria-label="제목" maxLength={200} value={title.value}
        onChange={(e) => title.change(e.target.value.replace(/\n/g, ' '))} onBlur={title.leave}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.currentTarget.blur();
        }}
      />
      <Unsaved draft={title} />
    </>
  );
}

function DescriptionEditor({ task, save }: { task: Task; save: (description: string) => Promise<unknown> }) {
  // 옆의 다른 업무를 누르거나 창을 닫아도 쓰던 글이 사라지지 않게, 칸을 벗어날 때 저장한다.
  const onLost = useLost(task, '설명을');
  const description = useDraft({ name: `description ${task.id}`, saved: task.description, save, isValid: () => true, onLost });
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
  const text = 'text-base leading-[1.6] md:text-[14px]';
  // 보기와 입력 칸의 글이 같은 자리에 놓이게 같은 틀을 쓴다.
  const box = '-mx-2 -my-1 min-h-14 w-[calc(100%+1rem)] rounded-[7px] border border-transparent px-[7px] py-[3px] hover:border-line';
  if (!task.canEdit) {
    return (
      <>
        <h2 className={SECTION}>설명</h2>
        {task.description ? <Markdown>{task.description}</Markdown> : <p className={`${text} text-muted`}>적어 둔 설명이 없습니다.</p>}
      </>
    );
  }
  return (
    <>
      <div className="relative">
        <h2 className={SECTION}>설명</h2>
        {/* 글 안의 링크에도 키보드로 갈 수 있게 글 자체에는 초점을 주지 않고, 초점을 받을 때만 보이는 버튼을 둔다. 화면 낭독기가 누를 수 있게 누르기는 막지 않는다. */}
        {!editing && (
          <button type="button" className="absolute right-0 bottom-1 h-7 cursor-default rounded-[7px] bg-surface px-2 text-[13px] font-medium opacity-0 focus-visible:opacity-100" onClick={() => setEditing(true)}>
            설명 고치기
          </button>
        )}
      </div>
      {editing ? (
        <textarea
          ref={area} autoFocus aria-label="설명" maxLength={20000} placeholder="설명을 적으세요. 칸을 벗어나면 저장됩니다."
          className={`${text} ${box} block field-sizing-content resize-none focus:border-edge`}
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
          {description.value ? <Markdown>{description.value}</Markdown> : <p className={`${text} text-muted`}>설명을 적으세요. 칸을 벗어나면 저장됩니다.</p>}
        </div>
      )}
      <Unsaved draft={description} />
    </>
  );
}
