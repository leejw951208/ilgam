import { useEffect, useRef, useState } from 'react';

interface Options {
  saved: string;
  save: (value: string) => Promise<unknown>;
  isValid: (value: string) => boolean;
  /** 입력을 멈추고 이만큼 지나면 저장한다. 없으면 칸을 벗어날 때만 저장한다. */
  delay?: number;
}

/** 칸을 벗어나거나 화면이 사라질 때 저장하는 입력값. 고치는 중이 아니면 서버 값을 그대로 보여 준다. */
export function useDraft({ saved, save, isValid, delay }: Options) {
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const commit = async (leaving: boolean) => {
    clearTimeout(timer.current);
    const value = unsaved.current;
    if (value === null) return;
    if (!isValid(value) || value.trim() === saved) {
      // 연도를 입력하는 중간값처럼 아직 끝나지 않은 입력은 지우지 않는다.
      if (leaving || isValid(value)) {
        unsaved.current = null;
        setDraft(null);
      }
      return;
    }
    unsaved.current = null;
    try {
      await save(value.trim());
      setDraft((current) => (current === value ? null : current));
    } catch {
      // 실패한 값은 남겨 두고, 다시 칸을 벗어날 때 저장한다.
      unsaved.current ??= value;
    }
  };

  const latest = useRef(commit);
  useEffect(() => { latest.current = commit; });
  useEffect(() => () => void latest.current(true), []);

  return {
    value: draft ?? saved,
    change: (value: string) => {
      setDraft(value);
      unsaved.current = value;
      clearTimeout(timer.current);
      if (delay !== undefined) timer.current = setTimeout(() => void latest.current(false), delay);
    },
    leave: () => void latest.current(true),
  };
}
