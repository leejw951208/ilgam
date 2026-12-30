import { useEffect, useRef, useState } from 'react';

interface Options {
  saved: string;
  save: (value: string) => Promise<unknown>;
  isValid: (value: string) => boolean;
}

/** 칸을 벗어나거나 화면이 사라질 때 저장하는 입력값. 고치는 중이 아니면 서버 값을 그대로 보여 준다. */
export function useDraft({ saved, save, isValid }: Options) {
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = useRef<string | null>(null);

  const commit = async () => {
    const value = unsaved.current;
    if (value === null) return;
    if (!isValid(value) || value.trim() === saved) {
      unsaved.current = null;
      setDraft(null);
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
  useEffect(() => () => void latest.current(), []);

  return {
    value: draft ?? saved,
    change: (value: string) => {
      setDraft(value);
      unsaved.current = value;
    },
    leave: () => void latest.current(),
  };
}
