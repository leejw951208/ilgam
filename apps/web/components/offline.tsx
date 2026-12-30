'use client';

import { useQueryClient } from '@tanstack/react-query';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { setOffline, useOffline } from '@/lib/offline';

/** 서비스 워커를 등록하고, 열어 본 화면을 저장하게 한다. https나 localhost가 아니면 브라우저가 지원하지 않는다. */
export function OfflineSupport() {
  const client = useQueryClient();
  const path = usePathname();
  const offline = useOffline();

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    if (navigator.serviceWorker.controller) return;
    // 처음 온 화면은 서비스 워커가 붙기 전에 내용을 받았다. 저장되도록 한 번 더 읽는다.
    const again = () => void client.invalidateQueries();
    navigator.serviceWorker.addEventListener('controllerchange', again, { once: true });
    return () => navigator.serviceWorker.removeEventListener('controllerchange', again);
  }, [client]);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.ready.then((ready) => ready.active?.postMessage({ type: 'visit', path }));
  }, [path]);

  useEffect(() => {
    const lost = () => setOffline(true);
    const back = () => void client.invalidateQueries();
    if (!navigator.onLine) lost();
    window.addEventListener('offline', lost);
    window.addEventListener('online', back);
    return () => { window.removeEventListener('offline', lost); window.removeEventListener('online', back); };
  }, [client]);

  // 기기는 연결되어 있는데 서버만 끊긴 때도 돌아온 것을 알 수 있게 가끔 확인하고, 돌아오면 저장본으로 채운 화면을 새로 읽는다.
  useEffect(() => {
    if (!offline) return;
    const timer = setInterval(() => void client.invalidateQueries({ queryKey: ['me'] }), 15_000);
    return () => { clearInterval(timer); void client.invalidateQueries(); };
  }, [offline, client]);

  return <OfflineNotice />;
}

export function OfflineNotice() {
  if (!useOffline()) return null;
  return (
    <p role="status" className="rounded-md bg-now-soft px-3.5 py-2.5 font-medium">
      오프라인입니다. 마지막으로 본 내용을 보여 줍니다. 등록과 수정은 연결된 뒤에 할 수 있습니다.
    </p>
  );
}
