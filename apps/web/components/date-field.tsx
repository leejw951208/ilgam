import { formatDate } from '@/lib/dates';
import { Icon } from './marks';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  empty: string;
  late?: boolean;
  icon?: boolean;
  /** 지우기 버튼에 더할 모양 */
  clearClass?: string;
}

/** 브라우저 날짜 칸을 투명하게 덮어, 고르기 전에는 "연도. 월. 일." 대신 짧은 글을 보인다. */
export function DateField({ value, onChange, onBlur, empty, late, icon = true, clearClass = '' }: Props) {
  return (
    <span className="inline-flex items-center">
      <span className="relative inline-flex h-9 items-center gap-1.5 rounded-[5px] px-2 text-base hover:bg-mist hover:text-ink has-focus-visible:outline-2 has-focus-visible:outline-ink md:h-8 md:text-sm">
        {icon && <Icon name="calendar" className="size-[15px]" />}
        <span className={`whitespace-nowrap ${late ? 'font-bold text-late' : value ? 'font-semibold text-ink' : 'font-normal text-muted'}`}>{value ? formatDate(value) : empty}</span>
        <input
          type="date" aria-label="마감일" className="absolute inset-0 w-full cursor-pointer opacity-0" value={value}
          onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
          onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* 지원하지 않으면 브라우저 기본 동작을 쓴다. */ } }}
        />
      </span>
      {value && <button type="button" aria-label="마감일 지우기" className={`grid size-8 place-items-center rounded-[5px] text-muted hover:bg-mist hover:text-ink md:size-6 ${clearClass}`} onClick={() => onChange('')}><Icon name="close" className="size-3" /></button>}
    </span>
  );
}
