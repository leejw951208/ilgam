'use client';

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { addDays, addMonths, weekdayOf, weeksOf } from '@/lib/calendar';
import { formatDate } from '@/lib/dates';
import { hasHolidays, holidayName } from '@/lib/holidays';
import { useHolidays } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Icon } from './marks';

interface Props {
  value: string;
  onChange: (value: string) => void;
  empty: string;
  label?: string;
  late?: boolean;
  icon?: boolean;
  /** 지우기 버튼에 더할 모양 */
  clearClass?: string;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const EDGE = 8;

/** 누르면 달력이 열리는 날짜 칸. 고른 날이 공휴일이면 이름을 함께 보인다. */
export function DateField({ value, onChange, empty, label = '마감일', late, icon = true, clearClass = '' }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { data: added } = useHolidays();
  const holiday = value && holidayName(value, added);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center">
      <button
        ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value ? formatDate(value) : '없음'}`}
        className="inline-flex h-9 items-center gap-1.5 rounded-[5px] px-2 text-base hover:bg-mist hover:text-ink md:h-8 md:text-sm" onClick={() => setOpen(true)}
      >
        {icon && <Icon name="calendar" className="size-[15px]" />}
        <span className={`whitespace-nowrap ${late ? 'font-bold text-late' : value ? 'font-semibold text-ink' : 'font-normal text-muted'}`}>{value ? formatDate(value) : empty}</span>
      </button>
      {value && <button type="button" aria-label={`${label} 지우기`} className={`grid size-8 place-items-center rounded-[5px] text-muted hover:bg-mist hover:text-ink md:size-6 ${clearClass}`} onClick={() => onChange('')}><Icon name="close" className="size-3" /></button>}
      <span role="status" className="px-2 py-1 text-[13px] leading-4 font-medium text-muted empty:hidden">{holiday && `공휴일: ${holiday}`}</span>
      {open && <Calendar value={value} label={label} anchor={button} added={added} onPick={onChange} onClose={() => { setOpen(false); button.current?.focus(); }} />}
    </span>
  );
}

interface CalendarProps {
  value: string;
  label: string;
  anchor: React.RefObject<HTMLButtonElement | null>;
  added?: { date: string; name: string }[];
  onPick: (date: string) => void;
  onClose: () => void;
}

function Calendar({ value, label, anchor, added, onPick, onClose }: CalendarProps) {
  const today = useToday();
  const box = useRef<HTMLDialogElement>(null);
  // 화살표로 옮겨 다니는 날. 이 날이 든 달을 보인다.
  const [day, setDay] = useState(value || today);
  const month = day.slice(0, 7);
  const weeks = weeksOf(day);
  const holidays = weeks.flat().flatMap((date) => { const name = date && holidayName(date, added); return name ? [{ date, name }] : []; });
  const focusDay = () => box.current?.querySelector<HTMLElement>('[data-day][tabindex="0"]')?.focus();

  // 업무 상세처럼 넘치는 부분을 자르는 곳에서도 다 보이게 화면 맨 위 층에 띄우고, 칸 옆의 자리 가운데 화면에 들어가는 곳에 놓는다.
  useEffect(() => {
    const dialog = box.current!;
    const place = () => {
      const at = anchor.current!.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = dialog;
      const below = at.bottom + 4;
      const top = below + height + EDGE <= innerHeight ? below : at.top - height - 4;
      dialog.style.left = `${Math.max(EDGE, Math.min(at.left, innerWidth - width - EDGE))}px`;
      dialog.style.top = `${Math.max(EDGE, Math.min(top, innerHeight - height - EDGE))}px`;
    };
    // 달력만 닫고 뒤의 상세 창은 그대로 두려고 먼저 받아서 멈춘다.
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dialog.close(); } };
    dialog.showModal();
    place();
    focusDay();
    const size = new ResizeObserver(place);
    size.observe(dialog);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      size.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [anchor]);

  const moved = useRef(false);
  useEffect(() => { if (moved.current) focusDay(); moved.current = false; }, [day]);

  const onKeyDown = (e: KeyboardEvent) => {
    const next = {
      ArrowLeft: () => addDays(day, -1), ArrowRight: () => addDays(day, 1), ArrowUp: () => addDays(day, -7), ArrowDown: () => addDays(day, 7),
      Home: () => addDays(day, -weekdayOf(day)), End: () => addDays(day, 6 - weekdayOf(day)),
      PageUp: () => addMonths(day, -1), PageDown: () => addMonths(day, 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    moved.current = true;
    setDay(next());
  };
  const turn = 'grid size-9 place-items-center rounded-[5px] text-muted hover:bg-mist hover:text-ink md:size-8';
  const [year, monthNumber] = month.split('-').map(Number);
  return (
    <dialog
      ref={box} aria-label={`${label} 고르기`} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      className="fixed m-0 max-h-[calc(100dvh-16px)] w-[316px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[7px] border border-edge bg-surface text-base text-ink shadow-lg backdrop:bg-transparent md:w-[284px] md:text-sm"
    >
      <div className="p-2.5">
        <div className="mb-1 flex items-center">
          <button type="button" aria-label="이전 달" className={turn} onClick={() => setDay(addMonths(day, -1))}><Icon name="right" className="size-4 rotate-180" /></button>
          <p aria-live="polite" className="flex-1 text-center font-bold">{year}년 {monthNumber}월</p>
          <button type="button" aria-label="다음 달" className={turn} onClick={() => setDay(addMonths(day, 1))}><Icon name="right" /></button>
        </div>
        <table role="grid" aria-label={`${year}년 ${monthNumber}월`} className="w-full table-fixed border-collapse" onKeyDown={onKeyDown}>
          <thead><tr>{WEEKDAYS.map((name) => <th key={name} scope="col" abbr={`${name}요일`} className="h-7 text-[13px] font-medium text-muted">{name}</th>)}</tr></thead>
          <tbody>
            {weeks.map((week, row) => (
              <tr key={row}>
                {week.map((date, column) => {
                  if (!date) return <td key={column} />;
                  const holiday = holidays.find((h) => h.date === date);
                  const chosen = date === value;
                  return (
                    <td key={column} aria-selected={chosen} className="p-px">
                      <button
                        type="button" data-day tabIndex={date === day ? 0 : -1} aria-current={date === today ? 'date' : undefined}
                        aria-label={`${formatDate(date)}${holiday ? `, ${holiday.name}` : ''}`} onClick={() => { onPick(date); box.current?.close(); }}
                        className={`relative grid h-10 w-full place-items-center rounded-[5px] md:h-[34px] ${chosen ? 'bg-done font-bold text-white' : `hover:bg-now-soft ${holiday ? 'font-bold' : ''}`} ${date === today && !chosen ? 'border border-edge' : ''}`}
                      >
                        {Number(date.slice(8))}
                        {holiday && <i aria-hidden className={`absolute bottom-[3px] size-1 rounded-full ${chosen ? 'bg-now' : 'bg-ink'}`} />}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {holidays.length > 0 && (
          <ul className="mt-2 border-t border-line px-1 pt-2 text-[13px] leading-5 text-muted">
            {holidays.map(({ date, name }) => <li key={date}><b className="inline-block w-9 font-semibold text-ink">{Number(date.slice(8))}일</b>{name}</li>)}
          </ul>
        )}
        {!hasHolidays(month.slice(0, 4)) && <p className="mt-2 border-t border-line px-1 pt-2 text-[13px] leading-5 text-muted">{year}년 공휴일은 아직 담겨 있지 않습니다.</p>}
      </div>
    </dialog>
  );
}
