'use client';

import type { CreateTaskBody } from '@ilgam/contract';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { isComposingEnter } from '@/lib/ime';
import { useCreateTask } from '@/lib/queries';
import { Icon } from './marks';
import { useOpenTask } from './new-task';
import { useToast } from './toast';
import { ErrorText } from './ui';

interface Props {
  /** 제목 말고 미리 정해 둔 값. 지금 보는 묶음, 담당자 등을 이어받는다. */
  preset: Omit<CreateTaskBody, 'title'>;
  /** 어디에 어떻게 등록되는지 */
  note?: ReactNode;
  /** 현황판 칸 안에 놓을 때 */
  card?: boolean;
}

/** 제목만 적어 등록하는 줄. 이어서 여러 개를 적을 수 있다. */
export function QuickAdd({ preset, note, card = false }: Props) {
  const create = useCreateTask();
  const toast = useToast();
  const openTask = useOpenTask();
  const sending = useRef(false);
  const [title, setTitle] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current || !title.trim()) return;
    sending.current = true;
    try {
      const task = await create.mutateAsync({ ...preset, title });
      // 응답을 기다리는 동안 다음 업무를 적기 시작했으면 지우지 않는다.
      setTitle((current) => (current === title ? '' : current));
      toast(`‘${task.title}’ 업무를 등록했습니다`, { label: '보기', run: () => openTask(task.id) });
    } catch {
      // 오류는 create.error로 보여 준다.
    } finally {
      sending.current = false;
    }
  };
  const shape = card
    ? 'h-9 gap-2 rounded-[7px] border border-dashed border-edge px-2.5 hover:bg-surface focus-within:border-solid focus-within:border-accent focus-within:bg-surface'
    : 'h-[38px] gap-[13px] border-b border-line pr-3.5 pl-[50px] focus-within:shadow-[inset_0_0_0_2px_var(--color-accent)]';
  return (
    <div className="shrink-0">
      <form onSubmit={submit} className={`flex items-center text-muted ${shape}`}>
        <Icon name="plus" className="size-[18px]" />
        <input
          aria-label="새 업무 제목" placeholder={card ? '제목을 적고 Enter' : '제목만 적고 Enter를 누르면 등록됩니다'} maxLength={200} autoComplete="off" enterKeyHint="done"
          className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none"
          value={title} onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (isComposingEnter({ key: e.key, keyCode: e.keyCode, isComposing: e.nativeEvent.isComposing })) e.preventDefault();
            if (e.key === 'Escape') e.currentTarget.blur();
          }}
        />
        {!card && note}
      </form>
      {card && note && <p className="px-1.5 pt-1 text-[12.5px] text-muted">{note}</p>}
      {create.error && <div className={card ? 'px-1.5 pt-1' : 'border-b border-line px-5 py-2'}><ErrorText error={create.error} /></div>}
    </div>
  );
}
