'use client';

import { useParams } from 'next/navigation';
import { TaskDetail } from '@/components/task-detail';

export default function TaskPage() {
  const { id } = useParams<{ id: string }>();
  return <div><TaskDetail id={id} flush /></div>;
}
