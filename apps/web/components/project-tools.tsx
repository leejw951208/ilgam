'use client';

import type { Bundle, ProjectSummary } from '@ilgam/contract';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useSave, useUnread } from '@/lib/queries';
import { ActivityList } from './activity-list';
import { Icon } from './marks';
import { Popover } from './popover';
import { useToast } from './toast';
import { ErrorText, Field } from './ui';

/** 프로젝트 설정으로 가는 버튼 */
export function ProjectSettingsLink({ project }: { project: ProjectSummary }) {
  const label = project.canManage ? '프로젝트 설정' : '멤버 보기';
  return <Link href={`/projects/${project.id}/settings`} aria-label={label} title={label} className="icon-btn"><Icon name="tune" className="size-[22px] md:size-[19px]" /></Link>;
}

/** 새 소식을 알리는 종. 내가 볼 수 있는 모든 프로젝트의 변경을 한데 모아 보이고, 확인하지 않은 것이 있으면 개수를 붙인다. */
export function NewsBell({ align = 'right' }: { align?: 'left' | 'right' }) {
  const client = useQueryClient();
  const { data } = useUnread();
  // 열었을 때 어디까지 봤었는지. 그 뒤의 이력을 새 소식으로 칠한다.
  const [since, setSince] = useState<number>();
  const count = data?.count ?? 0;
  const open = () => {
    if (!data) return;
    setSince(data.seenId);
    if (count) void api('/news/seen', 'POST').then(() => client.invalidateQueries({ queryKey: ['activities', '/news'] }));
  };
  return (
    <Popover
      kind="dialog" label={count ? `새 소식 ${count > 99 ? '99개 넘게' : `${count}개`} 있음` : '새 소식'} align={align} onOpen={open} className="shrink-0" buttonClass="icon-btn"
      button={<><Icon name="bell" className="size-[22px] md:size-5" />{count > 0 && <span className="absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-late px-1 text-[10px] leading-none font-bold text-white">{count > 9 ? '9+' : count}</span>}</>}
      menuClass="w-[420px] px-4 pt-3.5 pb-2"
    >
      {() => (
        <>
          <h2 className="heading">새 소식</h2>
          <p className="mt-0.5 mb-1 text-[13px] text-muted">내가 볼 수 있는 모든 프로젝트의 설정, 멤버, 묶음, 휴지통에서 바뀐 내용입니다. 아직 보지 않은 것은 파랗게 표시됩니다.</p>
          <ActivityList path="/news" newAfter={since} />
        </>
      )}
    </Popover>
  );
}

/** 묶음의 이름과 설명을 고치거나 묶음을 삭제한다. */
export function BundleEditor({ projectId, bundle, onDeleted }: { projectId: string; bundle: Bundle; onDeleted: () => void }) {
  const [name, setName] = useState(bundle.name);
  const [description, setDescription] = useState(bundle.description);
  const url = `/projects/${projectId}/bundles/${bundle.id}`;
  const save = useSave((body: { name: string; description: string }) => api<Bundle>(url, 'PATCH', body), 'tasks');
  const client = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<unknown>();
  // 묶음이 사라지면 이 메뉴도 함께 사라지므로, 알림과 화면 이동을 먼저 하고 목록을 새로 읽는다.
  const remove = async () => {
    setRemoving(true);
    try {
      await api<void>(url, 'DELETE');
      toast('묶음을 삭제했습니다');
      onDeleted();
      void client.invalidateQueries({ queryKey: ['tasks'] });
      void client.invalidateQueries({ queryKey: ['activities'] });
    } catch (error) {
      setRemoveError(error);
      setRemoving(false);
    }
  };
  return (
    <Popover
      label={`${bundle.name} 묶음 고치기`} kind="dialog" menuClass="w-80 p-3.5" className="shrink-0"
      buttonClass="icon-btn"
      button={<Icon name="more" className="size-[19px]" />}
    >
      {(close) => (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => { e.preventDefault(); save.mutate({ name, description }, { onSuccess: () => { close(); toast('묶음을 고쳤습니다'); } }); }}
        >
          <Field label="묶음 이름" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
          <div>
            <label htmlFor="bundle-description" className="mb-1 block text-sm font-medium">설명</label>
            <textarea id="bundle-description" className="field" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <ErrorText error={save.error ?? removeError} />
          <div className="flex items-center justify-between">
            <button className="btn btn-main" disabled={save.isPending || !name.trim()}>저장</button>
            <button
              type="button" className="btn-text" disabled={removing}
              onClick={() => { if (confirm(`‘${bundle.name}’ 묶음을 삭제할까요? 속한 업무는 남고 묶음 없음이 됩니다.`)) void remove(); }}
            >
              묶음 삭제
            </button>
          </div>
        </form>
      )}
    </Popover>
  );
}
