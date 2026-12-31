'use client';

import { type ApiTokenCreated, TOKENS_PER_USER } from '@ilgam/contract';
import { type FormEvent, useState } from 'react';
import { api, fieldError } from '@/lib/api';
import { formatWhen } from '@/lib/dates';
import { useSave, useTokens } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { useToast } from './toast';
import { ErrorText, Field, LinkBox, Loadable } from './ui';

/** 브라우저 밖(Claude Code의 MCP 등)에서 일감을 쓰기 위한 개인 토큰을 만들고 끊는다. */
export function ApiTokens() {
  const tokens = useTokens();
  const today = useToday();
  const toast = useToast();
  const [name, setName] = useState('');
  const create = useSave((body: { name: string }) => api<ApiTokenCreated>('/tokens', 'POST', body), 'tokens');
  const remove = useSave((id: string) => api<void>(`/tokens/${id}`, 'DELETE'), 'tokens');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ name }, { onSuccess: () => setName('') });
  };
  const wrong = fieldError(create.error, 'name');
  const full = (tokens.data?.length ?? 0) >= TOKENS_PER_USER;
  return (
    <section>
      <h2 className="heading mb-1.5">개인 토큰</h2>
      <div className="panel flex flex-col gap-3 p-4">
        <p className="text-muted">
          Claude Code 같은 도구가 내 이름으로 일감을 쓰게 할 때 넣는 값입니다. 업무를 보고, 등록하고, 고치고, 댓글을 달고, 휴지통으로 옮길 수 있습니다. 완전 삭제와 설정은 할 수 없습니다.
          비밀번호를 바꾸면 토큰도 모두 끊깁니다.
        </p>
        <Loadable query={tokens}>
          {!!tokens.data?.length && (
            <ul className="divide-y divide-line">
              {tokens.data.map((token) => (
                <li key={token.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="mr-auto min-w-0">
                    <span className="font-medium">{token.name}</span>{' '}
                    <span className="text-sm text-muted">{token.lastUsedAt ? `${formatWhen(token.lastUsedAt, today)}에 마지막으로 씀` : '아직 쓰지 않음'}</span>
                  </span>
                  <button
                    type="button" className="btn-text" aria-label={`${token.name} 토큰 끊기`} disabled={remove.isPending}
                    onClick={() => { if (confirm(`‘${token.name}’ 토큰을 끊을까요? 이 토큰을 넣어 둔 도구는 더는 일감을 쓸 수 없습니다.`)) remove.mutate(token.id, { onSuccess: () => { create.reset(); toast('토큰을 끊었습니다'); } }); }}
                  >
                    끊기
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Loadable>
        {create.data && (
          <LinkBox
            key={create.data.id} url={create.data.token} label="토큰"
            note={`‘${create.data.name}’ 토큰입니다. 이 값은 지금만 볼 수 있습니다. 복사해서 쓸 곳에 넣으세요. 남에게 보여 주지 마세요.`}
          />
        )}
        {full ? <p className="text-muted">토큰은 {TOKENS_PER_USER}개까지 만들 수 있습니다. 쓰지 않는 토큰을 끊으세요.</p> : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Field label="새 토큰 이름" hint="어디에 쓰는 토큰인지 알아볼 이름을 적습니다. 예: 내 노트북 Claude Code" value={name} maxLength={30} autoComplete="off" onChange={(e) => setName(e.target.value)} error={wrong} />
            <div><button className="btn" disabled={create.isPending || !name.trim()}>토큰 만들기</button></div>
          </form>
        )}
        <ErrorText error={(wrong ? null : create.error) ?? remove.error} />
      </div>
    </section>
  );
}
