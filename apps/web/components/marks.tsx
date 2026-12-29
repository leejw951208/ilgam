const PATHS = {
  plus: 'M8 3v10M3 8h10',
  close: 'm4 4 8 8M12 4l-8 8',
  down: 'm4.5 6.5 3.5 3.5 3.5-3.5',
  right: 'm6.3 4.5 3.5 3.5-3.5 3.5',
  updown: 'm5 6.2 3-3 3 3M5 9.8l3 3 3-3',
  arrow: 'M3 8h10M9.5 4.5 13 8l-3.5 3.5',
  flag: 'M3.5 14.2V2.2M3.5 2.8h8.6l-2 3 2 3H3.5',
  calendar: 'M2.2 4.8a1.6 1.6 0 0 1 1.6-1.6h8.4a1.6 1.6 0 0 1 1.6 1.6v7.4a1.6 1.6 0 0 1-1.6 1.6H3.8a1.6 1.6 0 0 1-1.6-1.6zM2.2 6.8h11.6M5.4 1.8v2.6M10.6 1.8v2.6',
};

export const Icon = ({ name, className = 'size-4' }: { name: keyof typeof PATHS; className?: string }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}>
    <path d={PATHS[name]} />
  </svg>
);

/** 반쯤 찬 네모. 진행 중 표시와 같은 모양이다. */
export const Logo = () => (
  <span className="flex items-center gap-[9px] text-[19px] font-extrabold tracking-[-0.03em]">
    <svg viewBox="0 0 16 16" aria-hidden className="size-5">
      <rect x="2" y="2" width="12" height="12" rx="2.4" fill="#fff" />
      <path d="M2 9h12v3a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" fill="#efbd1c" />
      <rect x="1.9" y="1.9" width="12.2" height="12.2" rx="2.4" fill="none" stroke="#6b6a61" strokeWidth="1.8" />
    </svg>
    일감
  </span>
);

/** 유형 이름의 첫 글자를 넣은 네모 */
export const TypeMark = ({ name }: { name: string }) => (
  <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-[3px] border-[1.3px] border-current text-[10px] leading-none font-bold">{[...name][0]}</span>
);

export const TypeLabel = ({ name }: { name: string }) => (
  <span className="inline-flex min-w-0 items-center gap-1.5">
    <TypeMark name={name} />
    <span className="truncate">{name}</span>
  </span>
);

export const Avatar = ({ name, mine = false }: { name: string; mine?: boolean }) => (
  <span aria-hidden className={`grid size-[22px] shrink-0 place-items-center rounded-full border text-xs leading-none font-bold ${mine ? 'border-done bg-done text-white' : 'border-edge bg-surface text-ink'}`}>{[...name][0]}</span>
);
