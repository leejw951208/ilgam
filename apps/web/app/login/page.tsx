'use client';

import type { Me } from '@ilgam/contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { AuthCard, ErrorText, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { unsent } from '@/lib/unsent';

export default function LoginPage() {
  const router = useRouter();
  const client = useQueryClient();
  const login = useMutation({
    mutationFn: (form: FormData) => api<Me>('/auth/login', 'POST', Object.fromEntries(form)),
    onSuccess: (me) => {
      client.clear();
      unsent.clear();
      client.setQueryData(['me'], me);
      router.replace(me.mustChangePassword ? '/password' : '/');
    },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    login.mutate(new FormData(e.currentTarget));
  };
  return (
    <AuthCard title="로그인">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="아이디" name="loginId" autoComplete="username" autoCapitalize="none" autoCorrect="off" required />
        <Field label="비밀번호" name="password" type="password" autoComplete="current-password" required />
        <ErrorText error={login.error} />
        <button className="btn btn-main" disabled={login.isPending}>로그인</button>
      </form>
      <p className="text-sm text-muted">비밀번호를 잊었다면 관리자에게 재설정 링크를 요청하세요.</p>
    </AuthCard>
  );
}
