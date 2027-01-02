'use client';

import { FILE_MAX_BYTES, FILES_PER_TASK, type Task, type TaskFile } from '@ilgam/contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, upload } from '@/lib/api';
import { formatWhen } from '@/lib/dates';
import { useOffline } from '@/lib/offline';
import { useFiles, useSave } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Icon } from './marks';
import { ErrorText, Loadable } from './ui';

const SMALL = 'h-8 rounded-[7px] px-2.5 text-[13px] font-medium';
const QUIET = `${SMALL} text-muted hover:bg-mist hover:text-ink`;
const MEGA = FILE_MAX_BYTES / 1024 / 1024;

export const fileSize = (bytes: number) =>
  bytes < 1024 ? `${bytes}B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;

function Item({ file, today, offline }: { file: TaskFile; today: string; offline: boolean }) {
  const [asking, setAsking] = useState(false);
  const remove = useSave(() => api<void>(`/files/${file.id}`, 'DELETE'), 'tasks');
  return (
    <li className="border-b border-line py-1.5 last:border-transparent">
      <div className="flex min-h-8 items-center gap-2">
        {/* 내용은 기기에 저장해 두지 않아 오프라인에서는 받을 수 없다. */}
        {offline
          ? <span className="min-w-0 truncate font-semibold">{file.name}</span>
          : <a href={`/api/files/${file.id}`} download={file.name} className="min-w-0 truncate font-semibold underline decoration-line underline-offset-4 hover:decoration-ink">{file.name}</a>}
        <span className="shrink-0 text-muted">{fileSize(file.size)}</span>
        {!asking && file.canDelete && <button type="button" className={`${QUIET} -mr-2 ml-auto shrink-0`} aria-label={`${file.name} 지우기`} onClick={() => setAsking(true)}>지우기</button>}
      </div>
      <p className="text-[13px] text-muted">{file.uploader.name} · <time dateTime={file.createdAt}>{formatWhen(file.createdAt, today)}</time></p>
      {asking && (
        <div role="alertdialog" aria-label="파일 지우기" className="mt-2 flex flex-wrap items-center justify-end gap-1.5 rounded-md bg-late-soft py-1.5 pr-1.5 pl-3">
          <p className="mr-auto font-medium">이 파일을 지울까요? 되돌릴 수 없습니다.</p>
          <ErrorText error={remove.error} />
          <button type="button" className={QUIET} onClick={() => setAsking(false)}>그만두기</button>
          <button type="button" autoFocus className={`${SMALL} bg-late font-bold text-white`} disabled={remove.isPending} onClick={() => remove.mutate()}>지우기</button>
        </div>
      )}
    </li>
  );
}

/** 업무에 붙인 파일. 고칠 수 있는 멤버만 올리고, 누르면 내려받는다. */
export function Files({ task }: { task: Task }) {
  const client = useQueryClient();
  const query = useFiles(task.id);
  const today = useToday();
  const offline = useOffline();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();
  const [doing, setDoing] = useState<string>();
  const add = useMutation({
    // 하나씩 올린다. 중간에 실패해도 앞에 올린 것은 남으므로 끝나면 늘 새로 읽는다.
    mutationFn: async (files: File[]) => {
      try {
        for (const file of files) {
          setDoing(file.name);
          await upload<TaskFile>(`/tasks/${task.id}/files?name=${encodeURIComponent(file.name)}`, file);
        }
      } finally {
        setDoing(undefined);
        void client.invalidateQueries({ queryKey: ['tasks'] });
        void client.invalidateQueries({ queryKey: ['activities'] });
      }
    },
  });
  const count = query.data?.length ?? task.fileCount;
  const choose = (chosen: File[]) => {
    add.reset();
    const big = chosen.find((file) => file.size > FILE_MAX_BYTES);
    const empty = chosen.find((file) => file.size === 0);
    if (count + chosen.length > FILES_PER_TASK) return setProblem(`업무 하나에 파일은 ${FILES_PER_TASK}개까지 붙일 수 있습니다.`);
    if (big) return setProblem(`‘${big.name}’은(는) ${MEGA}MB를 넘어 올릴 수 없습니다.`);
    if (empty) return setProblem(`‘${empty.name}’은(는) 빈 파일이라 올릴 수 없습니다.`);
    setProblem(undefined);
    if (chosen.length) add.mutate(chosen);
  };
  return (
    <>
      <Loadable query={query}>
        {query.data?.length
          ? <ul>{query.data.map((file) => <Item key={file.id} file={file} today={today} offline={offline} />)}</ul>
          : !task.canEdit && <p className="text-muted">붙인 파일이 없습니다.</p>}
      </Loadable>
      {task.canEdit && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <input
            ref={input} type="file" multiple hidden aria-label="붙일 파일"
            onChange={(e) => { choose([...(e.target.files ?? [])]); e.target.value = ''; }}
          />
          <button type="button" className={`${SMALL} -ml-2.5 flex items-center gap-1.5 text-muted hover:bg-mist hover:text-ink`} disabled={add.isPending || count >= FILES_PER_TASK} onClick={() => input.current?.click()}>
            <Icon name="plus" className="size-3.5" />파일 추가
          </button>
          <span className="text-[13px] text-muted" aria-live="polite">{doing ? `‘${doing}’ 올리는 중…` : `하나에 ${MEGA}MB까지`}</span>
        </div>
      )}
      {problem ? <p role="alert" className="text-sm font-medium text-late">{problem}</p> : <ErrorText error={add.error} />}
    </>
  );
}
