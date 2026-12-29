'use client';

import type { ProjectSummary } from '@ilgam/contract';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useUnread } from '@/lib/queries';
import { ActivityList } from './activity-list';
import { BellIcon, GearIcon } from './marks';
import { Popover } from './popover';

const BUTTON = 'relative grid size-[34px] place-items-center rounded-[5px] text-muted hover:bg-mist hover:text-ink aria-expanded:bg-now-soft aria-expanded:text-ink';

/** 프로젝트 설정으로 가는 톱니. 제목 옆에 둔다. */
export function ProjectSettingsLink({ project }: { project: ProjectSummary }) {
  const label = project.canManage ? '프로젝트 설정' : '멤버 보기';
  return <Link href={`/projects/${project.id}/settings`} aria-label={label} title={label} className={`${BUTTON} shrink-0`}><GearIcon /></Link>;
}

/** 프로젝트에서 바뀐 것을 알리는 종. 왼쪽 위 로고 옆(모바일은 제목 줄 오른쪽)에 두고, 확인하지 않은 변경이 있으면 개수를 붙인다. */
export function ProjectBell({ projectId, align = 'right' }: { projectId: string; align?: 'left' | 'right' }) {
  const client = useQueryClient();
  const { data } = useUnread(projectId);
  // 열었을 때 어디까지 봤었는지. 그 뒤의 이력을 새 소식으로 칠한다.
  const [since, setSince] = useState<number>();
  const count = data?.count ?? 0;
  const open = () => {
    if (!data) return;
    setSince(data.seenId);
    if (count) void api(`/projects/${projectId}/activities/seen`, 'POST').then(() => client.invalidateQueries({ queryKey: ['activities', `/projects/${projectId}/activities`] }));
  };
  return (
    <Popover
      label={count ? `프로젝트 이력, 새 소식 ${count}개` : '프로젝트 이력'} align={align} onOpen={open} className="shrink-0" buttonClass={BUTTON}
      button={<><BellIcon className="size-5" />{count > 0 && <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-late px-1 text-[10px] leading-none font-bold text-white">{count > 9 ? '9+' : count}</span>}</>}
      menuClass="max-h-[70dvh] w-[440px] overflow-y-auto px-4 pt-3 pb-2 max-md:fixed max-md:inset-x-4 max-md:top-16 max-md:w-auto"
    >
      {() => (
        <>
          <h2 className="heading">프로젝트 이력</h2>
          <p className="mb-1 text-[13px] text-muted">설정, 멤버, 묶음, 휴지통에서 바뀐 내용입니다. 새 소식은 노랗게 표시됩니다.</p>
          <ActivityList path={`/projects/${projectId}/activities`} newAfter={since} />
        </>
      )}
    </Popover>
  );
}
