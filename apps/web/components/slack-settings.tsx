'use client';

import type { Slack, SlackBody } from '@ilgam/contract';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, fieldError } from '@/lib/api';
import { useSave } from '@/lib/queries';
import { useToast } from './toast';
import { ErrorText, Field, Loadable } from './ui';

/** 프로젝트의 Slack 웹훅을 연결하고, 바꾸고, 끊고, 시험 삼아 보낸다. */
export function SlackSettings({ projectId }: { projectId: string }) {
  const path = `/projects/${projectId}/slack`;
  const query = useQuery({ queryKey: ['projects', projectId, 'slack'], queryFn: () => api<Slack>(path) });
  const save = useSave((body: SlackBody) => api<Slack>(path, 'PUT', body), 'projects');
  const remove = useSave(() => api<void>(path, 'DELETE'), 'projects');
  const test = useSave(() => api<void>(`${path}/test`, 'POST'));
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [editing, setEditing] = useState(false);
  const webhook = query.data?.webhook;
  const busy = save.isPending || remove.isPending || test.isPending;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    test.reset();
    save.mutate({ webhookUrl: url }, { onSuccess: () => { setUrl(''); setEditing(false); toast('웹훅 주소를 저장했습니다'); } });
  };
  const close = () => { setUrl(''); setEditing(false); save.reset(); };
  const wrong = fieldError(save.error, 'webhookUrl');
  return (
    <section>
      <h2 className="heading mb-1.5">Slack 알림</h2>
      <Loadable query={query}>
        <div className="panel flex flex-col gap-3 p-4">
          <p className="text-muted">업무 배정, 완료, 마감 전날(오전 9시)을 Slack 채널에 알립니다. Slack에서 발급받은 웹훅 주소를 넣으세요.</p>
          {webhook && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto min-w-0"><span className="font-medium">연결됨</span> <span className="text-sm text-muted">{webhook}</span></span>
              <button type="button" className="btn" disabled={busy} onClick={() => test.mutate(undefined, { onSuccess: () => toast('시험 알림을 보냈습니다') })}>시험 발송</button>
              {!editing && <button type="button" className="btn-text" disabled={busy} onClick={() => setEditing(true)}>주소 바꾸기</button>}
              <button
                type="button" className="btn-text" disabled={busy}
                onClick={() => { if (confirm('Slack 알림을 끊을까요? 다시 연결하려면 웹훅 주소가 필요합니다.')) remove.mutate(undefined, { onSuccess: () => { close(); test.reset(); toast('Slack 알림을 끊었습니다'); } }); }}
              >
                연결 끊기
              </button>
            </div>
          )}
          {(!webhook || editing) && (
            <form onSubmit={submit} className="flex flex-col gap-3">
              <Field label="웹훅 주소" value={url} maxLength={300} autoComplete="off" spellCheck={false} placeholder="https://hooks.slack.com/services/…" onChange={(e) => setUrl(e.target.value)} error={wrong} />
              <div className="flex items-center gap-2">
                <button className="btn" disabled={busy || !url.trim()}>저장</button>
                {editing && <button type="button" className="btn-text" onClick={close}>취소</button>}
              </div>
            </form>
          )}
          <ErrorText error={(wrong ? null : save.error) ?? remove.error ?? test.error} />
        </div>
      </Loadable>
    </section>
  );
}
