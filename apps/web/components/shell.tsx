'use client';

import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState, useSyncExternalStore } from 'react';
import { useStoredText } from '@/lib/use-stored';

const MIN = 180;
const MAX = 400;
const STEP = 10;
/** 목록과 상세가 나란히 보이기 시작하는 폭(--breakpoint-trio) */
const THREE_PANES = 1181;
const DETAIL = 388;
/** 메뉴를 넓혀도 남겨 두는 본문의 너비. 이보다 좁으면 목록 위의 단추들이 잘린다. */
const BODY = 480;

const useScreenWidth = () => useSyncExternalStore(
  (notify) => { window.addEventListener('resize', notify); return () => window.removeEventListener('resize', notify); },
  () => window.innerWidth,
  () => THREE_PANES,
);

/** 메뉴와 본문을 나란히 두고, 그 사이를 끌어 메뉴 넓이를 조절하게 한다. 정한 넓이는 기기에 기억한다. 휴대폰에서는 본문만 보인다. */
export function Shell({ menu, children }: { menu: ReactNode; children: ReactNode }) {
  const [stored, store] = useStoredText('ilgam.menu.width');
  const [dragged, setDragged] = useState<number>();
  /** 누른 자리와 경계 사이의 거리. 끌고 있지 않으면 undefined다. */
  const grip = useRef<number>(undefined);
  const screen = useScreenWidth();
  const three = screen >= THREE_PANES;
  // 좁은 창에서는 덜 넓게 보이되, 기억한 넓이는 그대로 둬 창을 넓히면 돌아오게 한다.
  const max = Math.max(MIN, Math.min(MAX, screen - BODY - (three ? DETAIL : 0)));
  const fit = (value: number) => Math.round(Math.min(max, Math.max(MIN, value)));
  const width = fit(dragged ?? (Number(stored) || (three ? 224 : 204)));

  const stop = () => { grip.current = undefined; setDragged(undefined); };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grip.current = e.clientX - width;
  };
  const onPointerMove = (e: PointerEvent) => { if (grip.current !== undefined) setDragged(fit(e.clientX - grip.current)); };
  const onPointerUp = () => {
    if (dragged !== undefined) store(String(dragged));
    stop();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = { ArrowLeft: width - STEP, ArrowRight: width + STEP, Home: MIN, End: max }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    store(String(fit(next)));
  };
  return (
    <div className="md:grid md:grid-cols-[var(--menu)_minmax(0,1fr)]" style={{ '--menu': `${width}px` } as CSSProperties}>
      {menu}
      <div
        role="separator" tabIndex={0} aria-orientation="vertical" aria-label="메뉴 넓이" aria-controls="menu" aria-valuenow={width} aria-valuemin={MIN} aria-valuemax={max}
        title="끌어서 넓이 조절, 두 번 누르면 원래대로" data-dragging={dragged !== undefined || undefined}
        className="fixed inset-y-0 left-[calc(var(--menu)-2px)] z-10 hidden w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-0 after:w-0.5 after:bg-accent after:opacity-0 after:transition-opacity hover:after:opacity-100 hover:after:delay-150 focus-visible:after:opacity-100 data-dragging:after:opacity-100 md:block pointer-coarse:w-5"
        // 끄는 동안 글자가 골라지지 않게 한다.
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={stop} onDoubleClick={() => store(null)} onKeyDown={onKeyDown}
      />
      {children}
    </div>
  );
}
