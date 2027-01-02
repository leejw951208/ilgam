'use client';

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { addDays, addMonths, weekdayOf, weeksOf } from '@/lib/calendar';
import { formatDate, quickDues } from '@/lib/dates';
import { hasHolidays, holidayName } from '@/lib/holidays';
import { useHolidays } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Icon } from './marks';

interface PickProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  /** 누르면 달력이 열리는 버튼의 내용 */
  button: ReactNode;
  buttonClass: string;
  /** 저장하는 동안 열지 못하게 한다. 초점을 잃지 않게 버튼 자체를 잠그지는 않는다. */
  disabled?: boolean;
  /** 오늘, 내일처럼 자주 고르는 날을 달력 위에 보인다. */
  quick?: boolean;
  /** 달력에서 날짜를 지울 수 있게 한다. */
  removable?: boolean;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const EDGE = 8;

/** 누르면 달력이 열리는 버튼 */
export function DatePick({ value, onChange, label = '마감일', button, buttonClass, disabled, quick, removable }: PickProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { data: added } = useHolidays();
  return (
    <>
      <button
        ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={value ? `${label}: ${formatDate(value)}` : label}
        className={buttonClass} aria-disabled={disabled || undefined} onClick={() => { if (!disabled) setOpen(true); }}
      >
        {button}
      </button>
      {open && <Calendar value={value} label={label} anchor={trigger} added={added} quick={quick} removable={removable} onPick={onChange} onClose={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }} />}
    </>
  );
}

/** 고른 날이 공휴일이면 그 이름 */
export function useHolidayName(date: string | null): string | undefined {
  const { data: added } = useHolidays();
  return (date && holidayName(date, added)) || undefined;
}

/** 날짜 칸. 고른 날이 공휴일이면 이름을 함께 보인다. */
export function DateField({ value, onChange, empty, label = '마감일', quick }: { value: string; onChange: (value: string) => void; empty: string; label?: string; quick?: boolean }) {
  const holiday = useHolidayName(value);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center">
      <DatePick
        value={value} onChange={onChange} label={label} quick={quick} buttonClass={`chip ${value ? 'border-accent bg-soft hover:bg-soft-strong' : ''}`}
        button={<><Icon name="calendar" className="size-[15px]" />{value ? formatDate(value) : empty}</>}
      />
      {value && <button type="button" aria-label={`${label} 지우기`} className="grid size-9 place-items-center rounded-[7px] text-muted hover:bg-rail hover:text-ink md:size-7" onClick={() => onChange('')}><Icon name="close" className="size-3.5" /></button>}
      <span role="status" className="px-1.5 py-1 text-[13px] leading-4 font-medium text-muted empty:hidden">{holiday && `공휴일: ${holiday}`}</span>
    </span>
  );
}

interface CalendarProps {
  value: string;
  label: string;
  anchor: React.RefObject<HTMLButtonElement | null>;
  added?: { date: string; name: string }[];
  quick?: boolean;
  removable?: boolean;
  onPick: (date: string) => void;
  onClose: () => void;
}

function Calendar({ value, label, anchor, added, quick, removable, onPick, onClose }: CalendarProps) {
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
  const pick = (date: string) => { onPick(date); box.current?.close(); };
  const turn = 'grid size-9 place-items-center rounded-[7px] text-muted hover:bg-rail hover:text-ink md:size-8';
  const [year, monthNumber] = month.split('-').map(Number);
  return (
    <dialog
      ref={box} aria-label={`${label} 고르기`} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      className="fixed m-0 max-h-[calc(100dvh-16px)] w-[316px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[9px] border border-line-strong bg-surface text-base font-normal tracking-[-0.01em] text-ink shadow-[0_12px_36px_rgb(23_32_48/0.2)] backdrop:bg-transparent md:w-[284px] md:text-sm"
    >
      <div className="p-2.5">
        {(quick || removable) && (
          <div className="mb-2 flex flex-wrap gap-1 border-b border-line pb-2.5">
            {quick && quickDues(today).map(({ label: name, date }) => <button key={date} type="button" aria-pressed={date === value} className="chip" onClick={() => pick(date)}>{name}</button>)}
            {removable && <button type="button" className="chip chip-plain" onClick={() => pick('')}>없음</button>}
          </div>
        )}
        <div className="mb-1 flex items-center">
          <button type="button" aria-label="이전 달" className={turn} onClick={() => setDay(addMonths(day, -1))}><Icon name="right" className="size-4 rotate-180" /></button>
          <p aria-live="polite" className="flex-1 text-center font-semibold">{year}년 {monthNumber}월</p>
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
                        aria-label={`${formatDate(date)}${holiday ? `, ${holiday.name}` : ''}`} onClick={() => pick(date)}
                        className={`relative grid h-10 w-full place-items-center rounded-[7px] md:h-[34px] ${chosen ? 'bg-accent font-semibold text-white' : `hover:bg-rail ${holiday ? 'font-bold' : ''}`} ${date === today && !chosen ? 'border border-edge' : ''}`}
                      >
                        {Number(date.slice(8))}
                        {holiday && <i aria-hidden className={`absolute bottom-[3px] size-1 rounded-full ${chosen ? 'bg-white' : 'bg-ink'}`} />}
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
