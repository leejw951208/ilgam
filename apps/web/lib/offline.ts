import { useSyncExternalStore } from 'react';

let offline = false;
const listeners = new Set<() => void>();

export const isOffline = () => offline;

export function setOffline(next: boolean): void {
  if (offline === next) return;
  offline = next;
  listeners.forEach((notify) => notify());
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
};

/** 서버에 닿지 않는지. 기기의 연결 상태가 아니라 마지막 요청의 결과로 정한다. */
export const useOffline = () => useSyncExternalStore(subscribe, isOffline, () => false);
