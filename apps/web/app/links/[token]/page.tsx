'use client';

import type { LinkInfo, Me } from '@ilgam/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { AuthCard, ErrorText, Field } from '@/components/ui';
import { ApiError, api, fieldError } from '@/lib/api';

export default function LinkPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const client = useQueryClient();
  // 가입을 마친 뒤 다시 읽으면 "이미 쓴 링크"가 잠깐 보이므로 한 번만 읽는다.
  const link = useQuery({ queryKey: ['links', token], queryFn: () => api<LinkInfo>(`/links/${token}`), staleTime: Infinity });
  const accept = useMutation({
    mutationFn: (form: FormData) => api<Me>(`/links/${token}`, 'POST', Object.fromEntries(form)),
    onSuccess: (me) => {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'links' });
      client.setQueryData(['me'], me);
      router.replace('/');
    },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    accept.mutate(new FormData(e.currentTarget));
  };
  if (!link.data) {
    if (!link.error) return <AuthCard title="링크 확인 중…">{null}</AuthCard>;
    const unusable = link.error instanceof ApiError && [404, 410].includes(link.error.status);
    return <AuthCard title="링크를 열 수 없습니다">{unusable ? <p>이미 썼거나, 취소됐거나, 기한이 지난 링크입니다. 관리자에게 새 링크를 요청하세요.</p> : <ErrorText error={link.error} />}</AuthCard>;
  }
  const invite = link.data.kind === 'invite';
  const hasFieldErrors = accept.error instanceof ApiError && !!accept.error.body.fields;
  return (
    <AuthCard title={invite ? '일감 시작하기' : '비밀번호 재설정'}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {invite ? (
          <>
            <Field label="아이디" name="loginId" autoComplete="username" autoCapitalize="none" autoCorrect="off" required hint="영문 소문자, 숫자, . _ - 로 3~30자" error={fieldError(accept.error, 'loginId')} />
            <Field label="이름" name="name" autoComplete="name" maxLength={30} required hint="업무와 이력에 보이는 이름" error={fieldError(accept.error, 'name')} />
          </>
        ) : <p>아이디 <b>{link.data.loginId}</b>의 새 비밀번호를 정하세요.</p>}
        <Field label={invite ? '비밀번호' : '새 비밀번호'} name="password" type="password" autoComplete="new-password" minLength={10} required hint="10자 이상" error={fieldError(accept.error, 'password')} />
        {!hasFieldErrors && <ErrorText error={accept.error} />}
        <button className="btn btn-main" disabled={accept.isPending}>{invite ? '가입하고 시작' : '비밀번호 재설정'}</button>
      </form>
    </AuthCard>
  );
}
