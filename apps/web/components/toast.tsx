'use client';

import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';

export interface Action { label: string; run: () => void }
interface Toast { id: number; message: string; action?: Action }

const Context = createContext<(message: string, action?: Action) => void>(() => {});

/** 화면 아래에 잠깐 뜨는 알림을 띄운다. 되돌리기 같은 버튼을 하나 붙일 수 있다. */
export const useToast = () => useContext(Context);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((message: string, action?: Action) => {
    clearTimeout(timer.current);
    setToast({ id: Date.now(), message, action });
    // 버튼이 있으면 누를 시간을 더 준다.
    timer.current = setTimeout(() => setToast(null), action ? 8000 : 2500);
  }, []);
  return (
    <Context value={show}>
      {children}
      <div role="status" className="pointer-events-none fixed inset-x-3.5 bottom-[calc(84px+env(safe-area-inset-bottom))] z-30 flex justify-center md:inset-x-0 md:bottom-7">
        {toast && (
          <p key={toast.id} className="pointer-events-auto flex items-center gap-[18px] rounded-[9px] bg-ink px-[18px] py-3 font-medium text-white shadow-[0_8px_28px_rgb(23_32_48/0.28)] max-md:w-full max-md:justify-between md:max-w-[560px]">
            <span className="line-clamp-2 min-w-0">{toast.message}</span>
            {toast.action && (
              <button type="button" className="shrink-0 font-semibold whitespace-nowrap text-link-on-ink focus-visible:outline-white" onClick={() => { setToast(null); toast.action!.run(); }}>
                {toast.action.label}
              </button>
            )}
          </p>
        )}
      </div>
    </Context>
  );
}
