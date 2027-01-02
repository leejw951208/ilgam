import { type Task, weekEnd } from '@ilgam/contract';
import { addDays } from './calendar';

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

/** 마감일을 빠르게 고르는 날. 이미 지났거나 앞의 것과 겹치는 날은 뺀다. */
export function quickDues(today: string): { label: string; date: string }[] {
  const sunday = weekEnd(today);
  const days = [
    { label: '오늘', date: today },
    { label: '내일', date: addDays(today, 1) },
    { label: '이번 주 금요일', date: addDays(sunday, -2) },
    { label: '다음 주 월요일', date: addDays(sunday, 1) },
  ];
  return days.filter(({ date }, i) => date >= today && days.findIndex((day) => day.date === date) === i);
}

/** 마감별로 나눈다. 이번 주는 내일부터 일요일까지다. 비어 있는 무리는 뺀다. */
export function groupByDue(tasks: Task[], today = seoulDate()): { label: string; tasks: Task[] }[] {
  const end = weekEnd(today);
  const labelOf = (due: string | null) => (due === null ? '마감일 없음' : due < today ? '지난 마감' : due === today ? '오늘' : due <= end ? '이번 주' : '다음 주부터');
  return ['지난 마감', '오늘', '이번 주', '다음 주부터', '마감일 없음']
    .map((label) => ({ label, tasks: tasks.filter((task) => labelOf(task.dueDate) === label) }))
    .filter((group) => group.tasks.length > 0);
}
