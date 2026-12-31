const PATHS = {
  plus: 'M8 3v10M3 8h10',
  close: 'm4 4 8 8M12 4l-8 8',
  down: 'm4.5 6.5 3.5 3.5 3.5-3.5',
  right: 'm6.3 4.5 3.5 3.5-3.5 3.5',
  updown: 'm5 6.2 3-3 3 3M5 9.8l3 3 3-3',
  arrow: 'M3 8h10M9.5 4.5 13 8l-3.5 3.5',
  flag: 'M3.5 14.2V2.2M3.5 2.8h8.6l-2 3 2 3H3.5',
  search: 'M7 11.8A4.8 4.8 0 1 0 7 2.2a4.8 4.8 0 0 0 0 9.6ZM10.5 10.5l3.3 3.3',
  calendar: 'M2.2 4.8a1.6 1.6 0 0 1 1.6-1.6h8.4a1.6 1.6 0 0 1 1.6 1.6v7.4a1.6 1.6 0 0 1-1.6 1.6H3.8a1.6 1.6 0 0 1-1.6-1.6zM2.2 6.8h11.6M5.4 1.8v2.6M10.6 1.8v2.6',
};

export const Icon = ({ name, className = 'size-4' }: { name: keyof typeof PATHS; className?: string }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}>
    <path d={PATHS[name]} />
  </svg>
);

const line24 = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const GearIcon = ({ className = 'size-[18px]' }: { className?: string }) => (
  <svg {...line24} className={`shrink-0 ${className}`}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const BellIcon = ({ className = 'size-[18px]' }: { className?: string }) => (
  <svg {...line24} className={`shrink-0 ${className}`}>
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    <path d="M6 8a6 6 0 0 1 12 0c0 4.5 1.4 6 2.7 7.3A1 1 0 0 1 20 17H4a1 1 0 0 1-.7-1.7C4.6 14 6 12.5 6 8" />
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

/** 상태 표시. 빈 네모가 차오르다가 완료에서 꽉 찬다. 색이 없어도 모양으로 구별된다. */
export function StatusMark({ kind, className = 'size-4' }: { kind: 'todo' | 'in_progress' | 'custom' | 'done'; className?: string }) {
  const box = (stroke: string) => <rect x="1.9" y="1.9" width="12.2" height="12.2" rx="2.4" fill="#fff" stroke={stroke} strokeWidth="1.8" />;
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={`shrink-0 ${className}`}>
      {kind === 'todo' && box('#73706b')}
      {kind === 'in_progress' && <>{box('#6b6a61')}<path d="M2.8 9h10.4v3a1.2 1.2 0 0 1-1.2 1.2H4A1.2 1.2 0 0 1 2.8 12z" fill="#efbd1c" /></>}
      {kind === 'custom' && <>{box('#33342f')}<path d="M2.8 5.6h10.4V12a1.2 1.2 0 0 1-1.2 1.2H4A1.2 1.2 0 0 1 2.8 12z" fill="#6b6a61" /></>}
      {kind === 'done' && <><rect x="1" y="1" width="14" height="14" rx="3.2" fill="#26261f" /><path d="M4.6 8.3 7 10.7l4.5-5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></>}
    </svg>
  );
}

const SEG = [['done', 'bg-done'], ['custom', 'bg-step'], ['in_progress', 'bg-[#efbd1c]'], ['todo', 'bg-[#c3c1bd]']] as const;

/** 업무 하나가 한 칸인 진행 막대. 완료에 가까운 것부터 짙은 색으로 놓는다. 업무가 많으면 비율로 그린다. */
export function Seg({ counts }: { counts: Record<'todo' | 'in_progress' | 'custom' | 'done', number> }) {
  const total = SEG.reduce((sum, [kind]) => sum + counts[kind], 0);
  return (
    <span aria-hidden className="mt-[7px] flex h-1.5 gap-0.5">
      {!total && <i className="flex-1 bg-[#c3c1bd]/50" />}
      {SEG.flatMap(([kind, color]) => (total > 24
        ? counts[kind] ? [<i key={kind} className={color} style={{ flexGrow: counts[kind] }} />] : []
        : Array.from({ length: counts[kind] }, (_, i) => <i key={kind + i} className={`flex-1 ${color}`} />)))}
    </span>
  );
}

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
