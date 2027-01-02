'use client';

import { type InputHTMLAttributes, type ReactNode, useId, useRef, useState } from 'react';
import { Logo } from './marks';

export function Field({ label, error, hint, ...input }: { label: string; error?: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <input id={id} className="field" aria-invalid={!!error} aria-describedby={note ? `${id}-note` : undefined} {...input} />
      {note && <p id={`${id}-note`} className={`mt-1 text-sm ${error ? 'text-late' : 'text-muted'}`}>{note}</p>}
    </div>
  );
}

export const ErrorText = ({ error }: { error: unknown }) =>
  error ? <p role="alert" className="text-sm font-medium text-late">{error instanceof Error ? error.message : '문제가 생겼습니다.'}</p> : null;

export function Loadable({ query, children }: { query: { isPending: boolean; error: unknown; data: unknown }; children: ReactNode }) {
  if (query.data !== undefined) return children;
  if (query.error) return <ErrorText error={query.error} />;
  return <p className="py-6 text-center text-muted">불러오는 중…</p>;
}

export function MoreButton({ query }: { query: { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean; error: unknown; fetchNextPage: () => unknown } }) {
  if (!query.hasNextPage) return null;
  return (
    <div className="mt-3">
      {query.isFetchNextPageError && <ErrorText error={query.error} />}
      <button type="button" className="btn w-full" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>더 보기</button>
    </div>
  );
}

/** 링크는 만들 때 한 번만 보인다. http로 접속하면 clipboard API가 없어서 직접 선택해 복사한다. */
export function LinkBox({ url, note, label = '링크' }: { url: string; note: string; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    input.current?.select();
    if (navigator.clipboard) await navigator.clipboard.writeText(url).then(() => setCopied(true), () => {});
    else setCopied(document.execCommand('copy'));
  };
  return (
    <div className="rounded-md bg-soft p-3">
      <p className="mb-2 text-sm">{note}</p>
      <div className="flex gap-2">
        <input ref={input} readOnly value={url} aria-label={label} className="field" onFocus={(e) => e.target.select()} />
        <button type="button" className="btn shrink-0" onClick={copy}>{copied ? '복사됨' : '복사'}</button>
      </div>
    </div>
  );
}

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-5 py-10">
      <div>
        <Logo />
        <h1 className="title mt-3">{title}</h1>
      </div>
      {children}
    </main>
  );
}
