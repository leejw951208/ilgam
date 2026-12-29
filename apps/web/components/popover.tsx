'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  label?: string;
  button: ReactNode;
  buttonClass: string;
  className?: string;
  menuClass?: string;
  align?: 'left' | 'right';
  /** 메뉴를 여는 순간에 부른다. */
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}

/** 버튼 아래에 뜨는 작은 메뉴. 바깥을 누르거나 Esc를 누르면 닫힌다. */
export function Popover({ label, button, buttonClass, className = '', menuClass = '', align = 'left', onOpen, children }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    // 메뉴만 닫고 뒤의 상세 창은 그대로 두려고 먼저 받아서 멈춘다.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  return (
    // 열려 있는 동안에는 뒤따르는 카드의 버튼보다 위에 둔다.
    <div ref={box} className={`relative ${className}`} style={open ? { zIndex: 20 } : undefined}>
      <button ref={trigger} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} className={buttonClass} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>{button}</button>
      {open && (
        <div role="menu" className={`absolute top-full z-10 mt-1 rounded-[7px] border border-edge bg-surface p-[5px] text-ink shadow-lg ${align === 'right' ? 'right-0' : 'left-0'} ${menuClass}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
