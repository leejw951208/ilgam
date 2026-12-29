'use client';

import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';

interface Action { label: string; run: () => void }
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
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-20 z-30 flex md:inset-x-auto md:bottom-5 md:left-[260px]">
        {toast && (
          <p key={toast.id} className="pointer-events-auto flex items-center rounded-md bg-ink px-4 py-2.5 font-medium text-white shadow-lg">
            {toast.message}
            {toast.action && (
              <button type="button" className="ml-4 font-bold text-now underline underline-offset-4" onClick={() => { setToast(null); toast.action!.run(); }}>
                {toast.action.label}
              </button>
            )}
          </p>
        )}
      </div>
    </Context>
  );
}
