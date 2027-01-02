'use client';

import { useParams } from 'next/navigation';
import { ProjectScreen } from '@/components/project-screen';
import { Loadable } from '@/components/ui';
import { useProject } from '@/lib/queries';

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const query = useProject(id);
  return <Loadable query={query}>{query.data && <ProjectScreen key={id} project={query.data} />}</Loadable>;
}
