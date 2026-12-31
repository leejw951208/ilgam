'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/marks';
import { NewsBell } from '@/components/project-tools';
import { TaskHeader, TaskRow } from '@/components/task-list';
import { TaskScreen } from '@/components/task-screen';
import { Loadable, MoreButton } from '@/components/ui';
import { useOffline } from '@/lib/offline';
import { useBundles, useMe, useProject, useProjects, useSearch } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { useWide } from '@/lib/use-wide';

/** 주소에 두는 조건과, 그 조건을 API에 보낼 때의 이름 */
const FILTERS = { project: 'projectId', bundle: 'bundleId', assignee: 'assigneeId', type: 'typeIds', state: 'state' } as const;

/** 볼 수 있는 모든 프로젝트에서 업무를 찾는다. 찾는 말과 조건은 주소에 둬서 업무를 열었다 닫아도 남는다. */
export default function SearchPage() {
  const params = useSearchParams();
  const router = useRouter();
  const today = useToday();
  const offline = useOffline();
  const wide = useWide();
  const input = useRef<HTMLInputElement>(null);
  const { data: me } = useMe();
  const { data: projects } = useProjects();
  const q = params.get('q') ?? '';
  const chosen = Object.fromEntries(Object.keys(FILTERS).map((key) => [key, params.get(key) ?? ''])) as Record<keyof typeof FILTERS, string>;
  const { data: project } = useProject(chosen.project || undefined);
  const { data: bundles } = useBundles(chosen.project || undefined);
  const [text, setText] = useState(q);

  /** 빈 값은 조건을 지운다. 잠시 뒤에 불려도 그때의 주소에서 고치도록 주소를 다시 읽는다. */
  const change = (changes: Record<string, string>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `/search?${query}` : '/search', { scroll: false });
  };

  // 글자를 칠 때마다 찾지 않고, 잠깐 멈추면 찾는다.
  useEffect(() => {
    if (text.trim() === q) return;
    const timer = setTimeout(() => change({ q: text.trim() }), 250);
    return () => clearTimeout(timer);
  }, [text, q]);

  // PC에서는 들어오자마자 칠 수 있게 한다. 휴대폰은 자판이 화면을 가리므로 두지 않는다.
  useEffect(() => {
    if (wide && !new URLSearchParams(window.location.search).has('task')) input.current?.focus();
  }, [wide]);

  const query = new URLSearchParams();
  if (q) query.set('q', q);
  for (const [key, name] of Object.entries(FILTERS) as [keyof typeof FILTERS, string][]) if (chosen[key]) query.set(name, chosen[key]);
  const found = useSearch(query.toString());
  const tasks = found.data ?? [];
  const narrowed = query.size > 0;

  // 묶음과 유형은 프로젝트마다 다르므로 프로젝트를 바꾸면 지운다. 담당자는 어느 프로젝트에나 있는 "나"와 "담당자 없음"만 남긴다.
  const chooseProject = (id: string) =>
    change({ project: id, bundle: '', type: '', assignee: chosen.assignee === me?.id || chosen.assignee === 'none' ? chosen.assignee : '' });
  const clear = () => {
    setText('');
    change({ q: '', ...Object.fromEntries(Object.keys(FILTERS).map((key) => [key, ''])) });
    input.current?.focus();
  };

  return (
    <TaskScreen>
      <header className="flex items-baseline gap-3 md:pt-[22px] md:pb-[18px]">
        <h1 className="title">검색</h1>
        <p className="text-muted md:text-[15px]">볼 수 있는 모든 프로젝트에서 찾습니다</p>
        {/* PC에서는 왼쪽 메뉴의 로고 옆에 있다. */}
        <div className="ml-auto self-center md:hidden"><NewsBell /></div>
      </header>
      <div role="search" className="@container">
        <div className="flex min-h-[52px] flex-wrap items-center gap-x-1 rounded-[7px] border-[1.5px] border-edge py-1 pr-2 focus-within:border-accent focus-within:ring-3 focus-within:ring-now-soft @4xl:flex-nowrap @4xl:py-0">
          <label className="flex min-w-0 flex-1 basis-60 items-center">
            <span className="flex shrink-0 items-center pr-3 pl-3.5"><Icon name="search" /></span>
            <input
              ref={input} className="h-10 w-full min-w-0 text-base font-medium outline-none placeholder:font-normal placeholder:text-quiet" aria-label="찾는 말" placeholder="제목이나 설명에 든 말, 업무 번호" maxLength={100} enterKeyHint="search"
              value={text} onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="flex basis-full flex-wrap items-center pl-1.5 text-muted @4xl:basis-auto @4xl:flex-nowrap @4xl:pl-0">
            <select className="pick" aria-label="프로젝트" value={chosen.project} onChange={(e) => chooseProject(e.target.value)}>
              <option value="">모든 프로젝트</option>
              {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {!!bundles?.items.length && (
              <select className="pick" aria-label="묶음" value={chosen.bundle} onChange={(e) => change({ bundle: e.target.value })}>
                <option value="">모든 묶음</option>
                {bundles.items.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                <option value="none">묶음 없음</option>
              </select>
            )}
            {project && (
              <select className="pick" aria-label="유형" value={chosen.type} onChange={(e) => change({ type: e.target.value })}>
                <option value="">모든 유형</option>
                {project.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            )}
            <select className="pick" aria-label="담당자" value={chosen.assignee} onChange={(e) => change({ assignee: e.target.value })}>
              <option value="">모든 담당자</option>
              {me && <option value={me.id}>나</option>}
              {project?.members.filter((m) => m.id !== me?.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              <option value="none">담당자 없음</option>
            </select>
            <select className="pick" aria-label="완료 여부" value={chosen.state} onChange={(e) => change({ state: e.target.value })}>
              <option value="">남은 업무와 완료</option>
              <option value="open">남은 업무</option>
              <option value="done">완료한 업무</option>
            </select>
            {narrowed && <button type="button" className="btn-text shrink-0" onClick={clear}>조건 지우기</button>}
          </div>
        </div>
      </div>
      <section className="@container" aria-label="찾은 업무">
        <TaskHeader show={chosen.project ? 'assignee' : 'project'} />
        {found.data === undefined && offline ? (
          <p className="py-10 text-center text-muted">오프라인에서는 검색할 수 없습니다. 연결된 뒤 다시 찾아보세요.</p>
        ) : (
          <Loadable query={found}>
            {!tasks.length && <p className="py-10 text-center text-muted">{narrowed ? '조건에 맞는 업무가 없습니다.' : '업무가 없습니다.'}</p>}
            <ul>{tasks.map((task) => <TaskRow key={task.id} task={task} today={today} show={chosen.project ? 'assignee' : 'project'} />)}</ul>
            <MoreButton query={found} />
          </Loadable>
        )}
      </section>
    </TaskScreen>
  );
}
