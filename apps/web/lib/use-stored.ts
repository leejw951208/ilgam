import { useCallback, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
};
// 저장소를 막아 둔 브라우저에서는 화면을 켜 둔 동안만 기억한다.
const memory = new Map<string, string>();
const read = (key: string) => {
  try {
    return memory.get(key) ?? window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** 이 기기에 기억하는 글. 기억한 것이 없으면 null이고, null을 주면 지운다. */
export function useStoredText(key: string): [string | null, (value: string | null) => void] {
  const stored = useSyncExternalStore(subscribe, () => read(key), () => null);
  const store = useCallback((value: string | null) => {
    if (value === null) memory.delete(key);
    else memory.set(key, value);
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch {
      // 기억하지 못해도 화면은 바뀐다.
    }
    listeners.forEach((notify) => notify());
  }, [key]);
  return [stored, store];
}

/** 이 기기에 기억하는 보기 방식. 고른 적이 없거나 모르는 값이면 첫 번째를 쓴다. */
export function useStored<T extends string>(key: string, choices: readonly [T, ...T[]]): [T, (value: T) => void] {
  const [stored, store] = useStoredText(key);
  return [choices.find((choice) => choice === stored) ?? choices[0], store];
}
