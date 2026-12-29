'use client';

import type { ProjectSummary } from '@ilgam/contract';
import Link from 'next/link';
import { ActivityList } from './activity-list';
import { BellIcon, GearIcon } from './marks';
import { Popover } from './popover';

const BUTTON = 'grid size-[34px] place-items-center rounded-[5px] text-muted hover:bg-mist hover:text-ink aria-expanded:bg-now-soft aria-expanded:text-ink';

/** 프로젝트 제목 옆의 도구: 프로젝트에서 바뀐 것을 보는 종과 설정으로 가는 톱니 */
export function ProjectTools({ project, align = 'left' }: { project: ProjectSummary; align?: 'left' | 'right' }) {
  const settings = project.canManage ? '프로젝트 설정' : '멤버 보기';
  return (
    <div className="flex shrink-0 items-center">
      <Popover label="프로젝트 이력" align={align} buttonClass={BUTTON} button={<BellIcon />} menuClass="max-h-[70dvh] w-[440px] overflow-y-auto px-4 pt-3 pb-2 max-md:fixed max-md:inset-x-4 max-md:top-16 max-md:w-auto">
        {() => (
          <>
            <h2 className="heading">프로젝트 이력</h2>
            <p className="mb-1 text-[13px] text-muted">설정, 멤버, 묶음, 휴지통에서 바뀐 내용입니다.</p>
            <ActivityList path={`/projects/${project.id}/activities`} />
          </>
        )}
      </Popover>
      <Link href={`/projects/${project.id}/settings`} aria-label={settings} title={settings} className={BUTTON}><GearIcon /></Link>
    </div>
  );
}
