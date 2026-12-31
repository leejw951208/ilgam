'use client';

import type { Comment, Task } from '@ilgam/contract';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/dates';
import { useComments, useMe, useSave } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Avatar } from './marks';
import { ErrorText, Loadable, MoreButton } from './ui';

/** 보내지 않은 글. 다른 업무를 보고 와도 남게 업무별로 둔다. */
const unsent = new Map<string, string>();

const BOX = 'block field-sizing-content w-full resize-none rounded-md border border-edge bg-surface px-3 py-2 text-base leading-6 placeholder:text-quiet md:text-[15px]';
const SMALL = 'h-8 rounded-[5px] px-2.5 text-[13px] font-medium';

/** 글을 쓰는 중의 Enter는 줄바꿈이고, Ctrl이나 ⌘와 함께 누르면 보낸다. */
const isSend = (e: KeyboardEvent) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing;

function Write({ taskId }: { taskId: string }) {
  const [text, setText] = useState(unsent.get(taskId) ?? '');
  const create = useSave((body: string) => api<Comment>(`/tasks/${taskId}/comments`, 'POST', { body }), 'tasks');
  const change = (value: string) => {
    setText(value);
    if (value) unsent.set(taskId, value);
    else unsent.delete(taskId);
  };
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || create.isPending) return;
    // 보내는 동안 더 적었으면 지우지 않는다.
    create.mutate(text, { onSuccess: () => { if ((unsent.get(taskId) ?? '') === text) change(''); } });
  };
  return (
    <form onSubmit={send} className="mb-3">
      <textarea
        aria-label="댓글 쓰기" placeholder="댓글을 적으세요" maxLength={5000} className={`${BOX} min-h-[68px]`}
        value={text} onChange={(e) => change(e.target.value)} onKeyDown={(e) => { if (isSend(e)) send(); }}
      />
      <div className="mt-2 flex items-center justify-end gap-3">
        <div className="mr-auto min-w-0"><ErrorText error={create.error} /></div>
        <span className="hidden text-[13px] text-quiet md:inline">Ctrl+Enter로 등록</span>
        <button className={`${SMALL} bg-accent font-bold text-white hover:bg-done`} disabled={create.isPending || !text.trim()}>등록</button>
      </div>
    </form>
  );
}

function Item({ comment, mine, today }: { comment: Comment; mine: boolean; today: string }) {
  const [mode, setMode] = useState<'read' | 'edit' | 'remove'>('read');
  const [text, setText] = useState(comment.body);
  const update = useSave((body: string) => api<Comment>(`/comments/${comment.id}`, 'PATCH', { body }), 'tasks');
  const remove = useSave(() => api<void>(`/comments/${comment.id}`, 'DELETE'), 'tasks');
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || update.isPending) return;
    update.mutate(text, { onSuccess: () => setMode('read') });
  };
  const quiet = `${SMALL} text-muted hover:bg-mist hover:text-ink`;
  return (
    <li className="border-b border-line py-3 last:border-transparent">
      <div className="flex min-h-8 items-center gap-2">
        <Avatar name={comment.author.name} mine={mine} />
        <b className="truncate font-semibold">{comment.author.name}</b>
        <time className="shrink-0 text-quiet" dateTime={comment.createdAt}>{formatWhen(comment.createdAt, today)}</time>
        {comment.editedAt && <span className="shrink-0 text-quiet">· 고침</span>}
        {mode === 'read' && (
          <span className="-mr-2 ml-auto flex shrink-0">
            {comment.canEdit && <button type="button" className={quiet} onClick={() => { setText(comment.body); setMode('edit'); }}>고치기</button>}
            {comment.canDelete && <button type="button" className={quiet} onClick={() => setMode('remove')}>지우기</button>}
          </span>
        )}
      </div>
      {mode === 'edit' ? (
        <form onSubmit={save} className="mt-1">
          <textarea
            autoFocus aria-label="댓글 고치기" maxLength={5000} className={`${BOX} min-h-[68px]`} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (isSend(e)) save();
              // 고치던 것만 그만두고 상세 창은 그대로 둔다.
              if (e.key === 'Escape') { e.stopPropagation(); setMode('read'); }
            }}
          />
          <div className="mt-2 flex items-center justify-end gap-1.5">
            <div className="mr-auto min-w-0"><ErrorText error={update.error} /></div>
            <button type="button" className={quiet} onClick={() => setMode('read')}>그만두기</button>
            <button className={`${SMALL} bg-accent font-bold text-white hover:bg-done`} disabled={update.isPending || !text.trim()}>저장</button>
          </div>
        </form>
      ) : (
        <p className="mt-1 text-base leading-6 whitespace-pre-wrap md:text-[15px]">{comment.body}</p>
      )}
      {mode === 'remove' && (
        <div role="alertdialog" aria-label="댓글 지우기" className="mt-2 flex flex-wrap items-center justify-end gap-1.5 rounded-md bg-late-soft py-1.5 pr-1.5 pl-3">
          <p className="mr-auto font-medium">이 댓글을 지울까요? 되돌릴 수 없습니다.</p>
          <ErrorText error={remove.error} />
          <button type="button" className={quiet} onClick={() => setMode('read')}>그만두기</button>
          <button type="button" autoFocus className={`${SMALL} bg-late font-bold text-white`} disabled={remove.isPending} onClick={() => remove.mutate()}>지우기</button>
        </div>
      )}
    </li>
  );
}

/** 업무의 댓글. 고칠 수 있는 멤버만 쓰고, 최근에 쓴 것부터 보인다. */
export function Comments({ task }: { task: Task }) {
  const query = useComments(task.id);
  const { data: me } = useMe();
  const today = useToday();
  return (
    <>
      {task.canEdit && <Write taskId={task.id} />}
      <Loadable query={query}>
        {query.data?.length
          ? <ul>{query.data.map((comment) => <Item key={comment.id} comment={comment} mine={comment.author.id === me?.id} today={today} />)}</ul>
          : !task.canEdit && <p className="text-muted">아직 댓글이 없습니다.</p>}
        <MoreButton query={query} />
      </Loadable>
    </>
  );
}
