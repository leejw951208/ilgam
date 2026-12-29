import type { Task } from '@ilgam/contract';

const seoul = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const WEEKDAYS = '일월화수목금토';

/** 한국 시간 기준 날짜(YYYY-MM-DD) */
export const seoulDate = (at: Date = new Date()) => seoul.format(at);

export function formatDate(date: string, today = seoulDate()): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${today.startsWith(`${year}-`) ? '' : `${year}년 `}${month}월 ${day}일 (${weekday})`;
}

/** 마감일까지 남은 날을 짧게 쓴다. */
export function daysLeft(date: string, today = seoulDate()): string {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (days < 0) return `${-days}일 지남`;
  return days === 0 ? '오늘' : days === 1 ? '내일' : `${days}일 남음`;
}

const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const formatDateTime = (iso: string) => `${formatDate(seoulDate(new Date(iso)))} ${time.format(new Date(iso))}`;

/** 이력에 쓰는 짧은 시각. 오늘과 어제는 날짜 대신 말로 쓴다. */
export function formatWhen(iso: string, today = seoulDate()): string {
  const at = new Date(iso);
  const date = seoulDate(at);
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  const [year, month, day] = date.split('-').map(Number);
  const label = days === 0 ? '오늘' : days === -1 ? '어제' : `${today.startsWith(`${year}-`) ? '' : `${year}년 `}${month}월 ${day}일`;
  return `${label} ${time.format(at)}`;
}

export function groupByDue(tasks: Task[], today = seoulDate()): { label: string; tasks: Task[] }[] {
  const groups = [
    { label: '지난 마감', has: (due: string | null) => due !== null && due < today },
    { label: '오늘', has: (due: string | null) => due === today },
    { label: '앞으로', has: (due: string | null) => due !== null && due > today },
    { label: '마감일 없음', has: (due: string | null) => due === null },
  ];
  return groups
    .map(({ label, has }) => ({ label, tasks: tasks.filter((t) => has(t.dueDate)) }))
    .filter((g) => g.tasks.length > 0);
}
