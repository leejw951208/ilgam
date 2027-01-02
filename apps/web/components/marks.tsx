// 24칸 격자에 그린 선 그림
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M18 6 6 18',
  down: 'm7 10 5 5 5-5',
  right: 'm10 7 5 5-5 5',
  back: 'm14 6-6 6 6 6',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  arrow: 'M5 12h14m-5.5-5.5L19 12l-5.5 5.5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4',
  calendar: 'M5 6h14v14H5zM5 10h14M9 3.5V7M15 3.5V7',
  flag: 'M6 21V4h11l-2.5 4L17 12H6',
  tray: 'M4 13h4.5l1.5 3h4l1.5-3H20M6.5 5h11L20 13v6H4v-6z',
  clock: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-12.5V12l3 2',
  board: 'M5 4h3v16H5zM11 4h3v10h-3zM17 4h3v13h-3z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 8c.5-4 3.5-5.5 7.5-5.5s7 1.5 7.5 5.5',
  bell: 'M10.3 21a1.94 1.94 0 0 0 3.4 0M6 8a6 6 0 0 1 12 0c0 4.5 1.4 6 2.7 7.3A1 1 0 0 1 20 17H4a1 1 0 0 1-.7-1.7C4.6 14 6 12.5 6 8',
  tune: 'M4 7h8M18 7h2M4 17h2M12 17h8M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, className = 'size-4' }: { name: IconName; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : name === 'check' ? 2.6 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}>
    <path d={PATHS[name]} />
  </svg>
);

type Kind = 'todo' | 'in_progress' | 'custom' | 'done';

/** 상태 표시. 빈 네모가 차오르다가 완료에서 체크가 된다. 색이 없어도 모양으로 구별된다. */
export const StatusMark = ({ kind, className = 'size-[17px]' }: { kind: Kind; className?: string }) => (
  <svg viewBox="0 0 18 18" fill="none" aria-hidden className={`shrink-0 ${className}`}>
    {kind === 'done' ? (
      <><rect x="1" y="1" width="16" height="16" rx="5" className="fill-ink" /><path d="m5.3 9.3 2.5 2.5 5-5.4" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></>
    ) : (
      <>
        <rect x="1.8" y="1.8" width="14.4" height="14.4" rx="4.4" fill="#fff" strokeWidth="1.6" className={kind === 'todo' ? 'stroke-edge' : 'stroke-ink'} />
        {kind === 'in_progress' && <path d="M4 9h10v2.6a2.4 2.4 0 0 1-2.4 2.4H6.4A2.4 2.4 0 0 1 4 11.6z" className="fill-now" />}
        {kind === 'custom' && <path d="M4 6.2h10v5.4a2.4 2.4 0 0 1-2.4 2.4H6.4A2.4 2.4 0 0 1 4 11.6z" className="fill-muted" />}
      </>
    )}
  </svg>
);

/** 반쯤 찬 네모. 진행 중 표시와 같은 모양이다. */
export const Logo = () => (
  <span className="flex items-center gap-2 text-[18px] font-bold tracking-[-0.03em] text-ink"><StatusMark kind="in_progress" className="size-5" />일감</span>
);

/** 완료한 만큼 차는 가는 막대 */
export const Progress = ({ done, total, className }: { done: number; total: number; className: string }) => (
  <span aria-hidden className={`h-1 shrink-0 overflow-hidden rounded-full bg-track ${className}`}><i className="block h-full rounded-full bg-accent" style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></span>
);

/** 유형 이름의 첫 글자를 넣은 네모 */
export const TypeMark = ({ name }: { name: string }) => (
  <span aria-hidden title={name} className="grid size-4 shrink-0 place-items-center rounded-[4px] border border-current text-[10px] leading-none font-semibold">{[...name][0]}</span>
);

export const Avatar = ({ name, mine = false, className = 'size-[22px] text-[11px]' }: { name: string; mine?: boolean; className?: string }) => (
  <span aria-hidden title={name} className={`grid shrink-0 place-items-center rounded-full leading-none font-semibold ${mine ? 'bg-ink text-white' : 'bg-face text-ink'} ${className}`}>{[...name][0]}</span>
);

/** 담당자가 없는 자리 */
export const NoFace = ({ className = 'size-[22px]' }: { className?: string }) => <span aria-hidden title="담당자 없음" className={`shrink-0 rounded-full border border-dashed border-edge ${className}`} />;
