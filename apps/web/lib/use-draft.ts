import { useEffect, useRef, useState } from 'react';
import { unsent } from './unsent';

interface Options {
  /** 저장하지 못한 글을 남겨 둘 이름 */
  name: string;
  saved: string;
  save: (value: string) => Promise<unknown>;
  isValid: (value: string) => boolean;
  /** 화면이 사라진 뒤에 저장에 실패했을 때 부른다. 화면이 있으면 그 자리에 오류가 보인다. */
  onLost: () => void;
}

/** 칸을 벗어나거나 화면이 사라질 때 저장하는 입력값. 고치는 중이 아니면 서버 값을 그대로 보여 준다. */
export function useDraft({ name, saved, save, isValid, onLost }: Options) {
  // 지난번에 저장하지 못한 글이 있으면 이어서 쓴다.
  const [kept] = useState(() => unsent.get(name) ?? null);
  const [draft, setDraft] = useState<string | null>(kept);
  const pending = useRef<string | null>(kept);
  const gone = useRef(false);

  const commit = async () => {
    const value = pending.current;
    if (value === null) return;
    pending.current = null;
    if (!isValid(value) || value.trim() === saved) {
      unsent.delete(name);
      setDraft(null);
      return;
    }
    try {
      await save(value.trim());
      if (unsent.get(name) === value) unsent.delete(name);
      setDraft((current) => (current === value ? null : current));
    } catch {
      // 실패한 값은 남겨 두고, 다시 칸을 벗어날 때 저장한다.
      pending.current ??= value;
      unsent.set(name, pending.current);
      if (gone.current) onLost();
    }
  };

  const latest = useRef(commit);
  useEffect(() => { latest.current = commit; });
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      void latest.current();
    };
  }, []);

  return {
    value: draft ?? saved,
    /** 지난번에 저장하지 못한 글을 보이고 있는지 */
    kept: kept !== null && draft !== null,
    change: (value: string) => {
      setDraft(value);
      pending.current = value;
    },
    leave: () => void latest.current(),
  };
}
