import { useSyncExternalStore } from 'react';

const QUERY = '(min-width: 48rem)';

/** PC 폭(md 이상)인지. 서버에서 그릴 때는 알 수 없어 undefined다. */
export function useWide(): boolean | undefined {
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia(QUERY);
      media.addEventListener('change', notify);
      return () => media.removeEventListener('change', notify);
    },
    () => window.matchMedia(QUERY).matches,
    () => undefined,
  );
}
