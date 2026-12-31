'use client';

import type { Task } from '@ilgam/contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { daysLeft, formatDate, groupByDue, seoulDate } from '@/lib/dates';
import { useTasks } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Icon, TypeLabel } from './marks';
import { StatusRail, StatusSelect } from './status';
import { useTaskHref } from './task-screen';
import { Loadable, MoreButton } from './ui';

type Filter = { projectId: string; bundleId?: string } | { assignee: 'me' };
type Show = 'project' | 'assignee';

/** 줄과 열 제목이 함께 쓰는 열 너비. 좁으면 프로젝트(담당자)와 마감일 열을 뺀다. */
const COLS = 'grid-cols-[minmax(0,1fr)_auto] @2xl:grid-cols-[minmax(0,1fr)_76px_80px_216px] @5xl:grid-cols-[minmax(0,1fr)_88px_124px_132px_92px_296px]';
const WIDE = 'hidden @5xl:block';

/** 열 제목. 좁으면 보이지 않는다. */
export const TaskHeader = ({ show }: { show: Show }) => (
  <div aria-hidden className={`hidden h-[38px] items-center ${COLS} text-[13px] font-medium text-quiet @2xl:grid`}>
    <span className="pl-3.5">업무</span>
    <span>유형</span>
    <span className={WIDE}>{show === 'project' ? '프로젝트' : '담당자'}</span>
    <span className={WIDE}>마감일</span>
    <span>남은 기간</span>
    <span>상태</span>
  </div>
);

export function TaskRow({ task, show, today }: { task: Task; show: Show; today: string }) {
  const href = useTaskHref();
  const open = useSearchParams().get('task') === task.id;
  const completed = task.completedAt && seoulDate(new Date(task.completedAt));
  const date = completed || task.dueDate;
  const late = !completed && task.dueDate !== null && task.dueDate < today;
  const dueStyle = late ? 'font-bold text-late' : '';
  const assignee = task.assignee ? task.assignee.name + (task.assignee.isProjectMember ? '' : ' (빠진 멤버)') : '담당자 없음';
  return (
    <li className={`group relative grid ${COLS} items-center gap-x-3 border-b border-line py-2.5 pr-3 pl-3.5 last:border-transparent @2xl:h-[42px] @2xl:gap-x-0 @2xl:p-0 ${open ? 'bg-now-soft shadow-[inset_3px_0_0_var(--color-accent)]' : 'hover:bg-mist/60'}`}>
      <Link
        href={href(task.id)} scroll={false} data-task={task.id} aria-current={open || undefined}
        className={`tracking-[-0.012em] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-[4px] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 md:text-[15px] @2xl:truncate @2xl:pr-5 @2xl:pl-3.5 ${completed ? 'font-medium text-muted' : 'font-semibold'}`}
      >
        <span className="mr-2 text-[13px] font-medium whitespace-nowrap text-muted tabular-nums">{task.key}</span>
        {task.title}
        {task.commentCount > 0 && <span className="ml-2 text-[13px] font-medium whitespace-nowrap text-muted">댓글 {task.commentCount}</span>}
        {task.fileCount > 0 && <span className="ml-2 text-[13px] font-medium whitespace-nowrap text-muted">파일 {task.fileCount}</span>}
      </Link>
      <div className="row-start-2 mt-1 flex flex-wrap gap-x-3 text-sm text-muted @2xl:contents">
        <TypeLabel name={task.type.name} />
        <span className={`truncate pr-2 @2xl:hidden @5xl:block`}>{show === 'project' ? task.project.name : assignee}</span>
        <span className={`whitespace-nowrap @2xl:hidden @5xl:block ${dueStyle}`}>{date && formatDate(date, today)}</span>
        <span className={`hidden whitespace-nowrap @2xl:block ${late ? dueStyle : task.dueDate === today && !completed ? 'font-bold text-ink' : ''}`}>{completed ? '완료' : task.dueDate && daysLeft(task.dueDate, today)}</span>
      </div>
      <StatusSelect task={task} className="relative z-1 col-start-2 row-span-2 row-start-1 @2xl:hidden" />
      <StatusRail task={task} quiet className="relative z-1 hidden @2xl:block" />
    </li>
  );
}

const BAND: Record<string, string> = { '지난 마감': 'bg-late-soft text-late', 오늘: 'bg-now-soft' };

export function TaskList({ filter, empty }: { filter: Filter; empty: string }) {
  const [showDone, setShowDone] = useState(false);
  const today = useToday();
  const query = useTasks(filter, false);
  const tasks = query.data ?? [];
  const show: Show = 'projectId' in filter ? 'assignee' : 'project';
  return (
    <section className="@container">
      <TaskHeader show={show} />
      <div className="flex flex-col gap-4 md:gap-3.5">
        <Loadable query={query}>
          {!tasks.length && <p className="py-10 text-center text-muted">{empty}</p>}
          {groupByDue(tasks, today).map((group) => (
            <div key={group.label}>
              <h2 className={`band ${BAND[group.label] ?? ''}`}>
                {group.label === '지난 마감' && <Icon name="flag" />}
                {group.label}
                {/* 아직 다 읽지 않았으면 개수가 틀리므로 보이지 않는다. */}
                {!query.hasNextPage && <span className={`text-sm font-medium tracking-normal ${group.label === '지난 마감' ? '' : 'text-muted'}`}>{group.tasks.length}</span>}
              </h2>
              <ul>{group.tasks.map((task) => <TaskRow key={task.id} task={task} today={today} show={show} />)}</ul>
            </div>
          ))}
          <MoreButton query={query} />
        </Loadable>
        <div>
          <h2>
            <button type="button" className="band hover:bg-rail" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
              <Icon name={showDone ? 'down' : 'right'} />완료한 업무
            </button>
          </h2>
          {showDone && <DoneTasks filter={filter} show={show} today={today} />}
        </div>
      </div>
    </section>
  );
}

function DoneTasks({ filter, show, today }: { filter: Filter; show: Show; today: string }) {
  const query = useTasks(filter, true);
  return (
    <Loadable query={query}>
      {query.data?.length ? <ul>{query.data.map((task) => <TaskRow key={task.id} task={task} today={today} show={show} />)}</ul> : <p className="px-3.5 py-3 text-muted">완료한 업무가 없습니다.</p>}
      <MoreButton query={query} />
    </Loadable>
  );
}
