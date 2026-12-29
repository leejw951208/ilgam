'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { QuickAdd } from '@/components/quick-add';
import { TaskList } from '@/components/task-list';
import { TaskScreen } from '@/components/task-screen';
import { Loadable } from '@/components/ui';
import { useProject } from '@/lib/queries';

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const query = useProject(id);
  const project = query.data;
  return (
    <Loadable query={query}>
      {project && (
        <TaskScreen>
          <div className="md:pt-[22px] md:pb-[18px]">
            <div className="flex items-start justify-between gap-3">
              <h1 className="title">{project.name}</h1>
              <Link href={`/projects/${id}/settings`} className="btn-text inline-flex shrink-0 items-center">{project.canManage ? '프로젝트 설정' : '멤버와 이력'}</Link>
            </div>
            {project.description && <p className="mt-1 whitespace-pre-wrap text-muted md:text-[15px]">{project.description}</p>}
          </div>
          {project.canEdit && <QuickAdd projectId={id} />}
          <TaskList filter={{ projectId: id }} empty="남은 업무가 없습니다." />
        </TaskScreen>
      )}
    </Loadable>
  );
}
