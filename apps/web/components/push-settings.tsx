'use client';

import type { Me } from '@ilgam/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { disablePush, enablePush, pushState } from '@/lib/push';
import { useSave } from '@/lib/queries';
import { useToast } from './toast';
import { ErrorText } from './ui';

/** 이 기기에서 푸시 알림을 켜고, 끄고, 시험 삼아 받아 본다. 기기마다 따로 켠다. */
export function PushSettings({ me }: { me: Me }) {
  const client = useQueryClient();
  const toast = useToast();
  // 서버가 아니라 이 브라우저의 상태라서 저장해 두지 않고 열 때마다 읽는다.
  const state = useQuery({ queryKey: ['push', me.id], queryFn: () => pushState(me.id), gcTime: 0, staleTime: 0 });
  const refresh = () => client.invalidateQueries({ queryKey: ['push'] });
  const on = useSave(() => enablePush(me.id).finally(refresh));
  const off = useSave(() => disablePush().finally(refresh));
  const test = useSave(() => api<void>('/push/test', 'POST'));
  const busy = on.isPending || off.isPending || test.isPending;
  return (
    <section>
      <h2 className="heading mb-1.5">알림</h2>
      <div className="panel flex flex-col gap-3 p-4">
        <p className="text-muted">나에게 배정된 업무, 내가 맡은 업무에 달린 댓글, 내 업무의 마감 전날(오전 9시)을 이 기기에 알립니다. 기기마다 따로 켭니다.</p>
        {state.data === 'unsupported' && (
          <p>이 브라우저에서는 알림을 받을 수 없습니다. https 주소로 접속해야 하고, iPhone과 iPad는 홈 화면에 추가한 앱에서만 받을 수 있습니다.</p>
        )}
        {state.data === 'blocked' && <p>브라우저에서 이 사이트의 알림을 막아 두었습니다. 브라우저 설정에서 알림을 허용한 뒤 다시 여세요.</p>}
        {state.data === 'off' && (
          <div><button type="button" className="btn" disabled={busy} onClick={() => on.mutate(undefined, { onSuccess: () => toast('이 기기에서 알림을 받습니다') })}>이 기기에서 알림 받기</button></div>
        )}
        {state.data === 'on' && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto font-medium">이 기기에서 받는 중</span>
            <button type="button" className="btn" disabled={busy} onClick={() => test.mutate(undefined, { onSuccess: () => toast('시험 알림을 보냈습니다') })}>시험 알림</button>
            <button type="button" className="btn-text" disabled={busy} onClick={() => { test.reset(); off.mutate(undefined, { onSuccess: () => toast('이 기기의 알림을 껐습니다') }); }}>알림 끄기</button>
          </div>
        )}
        <ErrorText error={on.error ?? off.error ?? test.error} />
      </div>
    </section>
  );
}
