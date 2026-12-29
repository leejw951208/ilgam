'use client';

import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Board } from '@/components/board';
import { QuickAdd } from '@/components/quick-add';
import { TaskList } from '@/components/task-list';
import { TaskScreen } from '@/components/task-screen';
import { NewsBell, ProjectSettingsLink } from '@/components/project-tools';
import { Loadable } from '@/components/ui';
import { useBundles, useProject } from '@/lib/queries';
import { useWide } from '@/lib/use-wide';

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const query = useProject(id);
  const project = query.data;
  const wide = useWide();
  const { data: bundles } = useBundles(id);
  const bundle = useSearchParams().get('bundle');
  const router = useRouter();
  const path = usePathname();
  return (
    <Loadable query={query}>
      {project && (
        <TaskScreen>
          {/* 좁은 화면에서는 칸을 나란히 둘 수 없어 목록으로 보인다. 보이지 않는 쪽은 그리지 않아 업무를 두 번 읽지 않는다. */}
          {wide === false && (
          <div className="flex flex-col gap-5">
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-1"><h1 className="title truncate">{project.name}</h1><ProjectSettingsLink project={project} /></div>
                <NewsBell />
              </div>
              {project.description && <p className="mt-1 whitespace-pre-wrap text-muted">{project.description}</p>}
            </div>
            {project.canEdit && <QuickAdd projectId={id} />}
            {!!bundles?.items.length && (
              <select className="chip self-start" aria-label="묶음" value={bundle ?? ''} onChange={(e) => router.push(e.target.value ? `${path}?bundle=${e.target.value}` : path, { scroll: false })}>
                <option value="">전체 업무</option>
                {bundles.items.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                <option value="none">묶음 없음</option>
              </select>
            )}
            <TaskList key={bundle} filter={{ projectId: id, ...(bundle && { bundleId: bundle }) }} empty="남은 업무가 없습니다." />
          </div>
          )}
          {wide && <Board project={project} />}
        </TaskScreen>
      )}
    </Loadable>
  );
}
