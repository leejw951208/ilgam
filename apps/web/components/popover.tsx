'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  label?: string;
  button: ReactNode;
  buttonClass: string;
  className?: string;
  menuClass?: string;
  align?: 'left' | 'right';
  /** 고르는 줄이 아니라 글이나 입력 칸이 들어 있으면 dialog */
  kind?: 'menu' | 'dialog';
  /** 저장하는 동안 열지 못하게 한다. 초점을 잃지 않게 버튼 자체를 잠그지는 않는다. */
  disabled?: boolean;
  /** 메뉴를 여는 순간에 부른다. */
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}

const EDGE = 8;

/**
 * 버튼 옆에 뜨는 작은 메뉴. 바깥을 누르거나 Esc를 누르면 닫힌다.
 * 목록이나 현황판 칸처럼 넘치는 부분을 자르는 곳에서도 다 보이게 화면 맨 위 층에 띄우고, 화면에 들어가는 자리에 놓는다.
 */
export function Popover({ label, button, buttonClass, className = '', menuClass = '', align = 'left', kind = 'menu', disabled, onOpen, children }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (!open) return;
    const panel = menu.current!;
    const place = () => {
      if (!trigger.current) return;
      const at = trigger.current.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = panel;
      const below = at.bottom + 4;
      const top = below + height + EDGE <= innerHeight ? below : at.top - height - 4;
      panel.style.left = `${Math.max(EDGE, Math.min(align === 'right' ? at.right - width : at.left, innerWidth - width - EDGE))}px`;
      panel.style.top = `${Math.max(EDGE, Math.min(top, innerHeight - height - EDGE))}px`;
    };
    const items = () => [...panel.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    const onPointer = (e: PointerEvent) => { if (!panel.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      const list = items();
      const at = list.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') {
        // 메뉴만 닫고 뒤의 창은 그대로 두려고 먼저 받아서 멈춘다.
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      } else if (e.key === 'Tab' && at >= 0 && kind === 'menu') {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      } else if (list.length && panel.contains(document.activeElement) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        e.stopPropagation();
        list[(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + list.length) % list.length]!.focus();
      }
    };
    panel.showPopover();
    place();
    (panel.querySelector<HTMLElement>('[data-focus]') ?? panel.querySelector<HTMLElement>('[aria-checked="true"]') ?? items()[0])?.focus({ preventScroll: true });
    const size = new ResizeObserver(place);
    size.observe(panel);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      size.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
      if (panel.matches(':popover-open')) panel.hidePopover();
    };
  }, [open, align, kind]);
  return (
    <div className={className}>
      <button
        ref={trigger} type="button" aria-label={label} title={label} aria-haspopup={kind} aria-expanded={open} aria-disabled={disabled || undefined} className={buttonClass}
        onClick={() => { if (disabled) return; if (!open) onOpen?.(); setOpen(!open); }}
      >
        {button}
      </button>
      {open && (
        <div
          ref={menu} popover="manual" role={kind} aria-label={label}
          className={`fixed inset-auto m-0 max-h-[min(70dvh,520px)] max-w-[calc(100vw-16px)] min-w-[180px] overflow-y-auto rounded-[9px] border border-line-strong bg-surface p-1.5 text-left text-base font-normal tracking-[-0.01em] whitespace-normal text-ink shadow-[0_12px_36px_rgb(23_32_48/0.2)] md:text-sm ${menuClass}`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export interface Option<T extends string = string> { value: T; label: ReactNode }

/** 여럿 가운데 하나를 고르는 메뉴 */
export function Choose<T extends string>({ options, value, onChoose, ...popover }: { options: Option<T>[]; value?: T; onChoose: (value: T) => void } & Omit<Props, 'children' | 'kind'>) {
  return (
    <Popover {...popover}>
      {(close) => options.map((option) => (
        <button key={option.value} type="button" role="menuitemradio" aria-checked={option.value === value} className="item" onClick={() => { close(); if (option.value !== value) onChoose(option.value); }}>
          {option.label}
        </button>
      ))}
    </Popover>
  );
}
