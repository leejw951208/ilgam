'use client';

import type { Me } from '@ilgam/contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { AuthCard, ErrorText, Field } from '@/components/ui';
import { api, fieldError } from '@/lib/api';
import { useMe } from '@/lib/queries';

export default function PasswordPage() {
  const router = useRouter();
  const client = useQueryClient();
  const { data: me } = useMe();
  const change = useMutation({
    mutationFn: (form: FormData) => api('/me/password', 'PUT', Object.fromEntries(form)),
    onSuccess: () => {
      client.setQueryData<Me>(['me'], (old) => old && { ...old, mustChangePassword: false });
      router.replace(me?.mustChangePassword ? '/' : '/settings');
    },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    change.mutate(new FormData(e.currentTarget));
  };
  return (
    <AuthCard title="비밀번호 변경">
      {me?.mustChangePassword && <p>처음 받은 비밀번호를 새 비밀번호로 바꾸면 시작할 수 있습니다.</p>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input type="hidden" autoComplete="username" value={me?.loginId ?? ''} readOnly />
        <Field label="현재 비밀번호" name="currentPassword" type="password" autoComplete="current-password" required error={fieldError(change.error, 'currentPassword')} />
        <Field label="새 비밀번호" name="newPassword" type="password" autoComplete="new-password" minLength={10} required hint="10자 이상" error={fieldError(change.error, 'newPassword')} />
        {!fieldError(change.error, 'currentPassword') && !fieldError(change.error, 'newPassword') && <ErrorText error={change.error} />}
        <button className="btn btn-main" disabled={change.isPending}>변경</button>
      </form>
      {me && !me.mustChangePassword && <Link href="/settings" className="text-sm text-muted underline underline-offset-4">설정으로 돌아가기</Link>}
    </AuthCard>
  );
}
