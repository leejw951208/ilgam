'use client';

import type { StatusKind, Task, UpdateTasksBody } from '@ilgam/contract';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ro } from '@/lib/korean';
import { type Action, useToast } from './toast';

export type Patch = Omit<UpdateTasksBody['tasks'][number], 'id'>;
interface Change {
  tasks: Task[];
  /** 업무마다 값이 다르면(프로젝트마다 상태가 다르다) 함수로 준다. */
  set: Patch | ((task: Task) => Patch);
  message: string;
  /** 상태를 바꿀 때 옮겨 갈 상태의 종류 */
  kind?: StatusKind;
}

export const messageOf = (error: unknown, fallback = '저장하지 못했습니다.') => (error instanceof Error ? error.message : fallback);
const refresh = (client: QueryClient) => Promise.all(['tasks', 'activities'].map((key) => client.invalidateQueries({ queryKey: [key] })));

/** 바꾼 내용을 알리는 글. what에는 조사를 붙여 준다(예: 상태를). 비웠으면 to를 null로 준다. */
export function told(tasks: Task[], what: string, to: string | null): string {
  const whose = tasks.length === 1 ? `‘${tasks[0]!.title}’ ${what}` : `업무 ${tasks.length}개의 ${what}`;
  return to === null ? `${whose} 비웠습니다` : `${whose} ${ro(to)} 바꿨습니다`;
}

/** 알림 띠에 붙일 되돌리기. tasks는 바꾸기 전의 업무다. */
export function useUndo() {
  const client = useQueryClient();
  const toast = useToast();
  return (tasks: Task[], changed: Patch, kind?: StatusKind): Action | undefined => {
    // 완료일과 시작일은 상태를 되돌려도 돌아오지 않는다. 그대로 되돌릴 수 없으면 버튼을 보이지 않는다.
    if (kind && tasks.some((task) => task.completedAt || (kind === 'todo' && task.startedAt))) return undefined;
    // 프로젝트에서 빠진 사람에게는 다시 맡길 수 없다.
    if ('assigneeId' in changed && tasks.some((task) => task.assignee?.isProjectMember === false)) return undefined;
    const body: UpdateTasksBody = {
      undo: true,
      tasks: tasks.map((task) => ({
        id: task.id,
        ...('statusId' in changed && { statusId: task.status.id, order: task.order }),
        ...('assigneeId' in changed && { assigneeId: task.assignee?.id ?? null }),
        ...('bundleId' in changed && { bundleId: task.bundle?.id ?? null }),
        ...('dueDate' in changed && { dueDate: task.dueDate }),
      })),
    };
    const run = () => api<void>('/tasks', 'PATCH', body).then(
      () => { toast('되돌렸습니다'); return refresh(client); },
      (error: unknown) => toast(messageOf(error, '되돌리지 못했습니다.')),
    );
    return { label: '되돌리기', run: () => void run() };
  };
}

/** 업무 하나나 여러 개의 상태, 담당자, 마감일, 묶음을 바꾸고, 되돌리기를 붙여 알린다. */
export function useChangeTasks() {
  const client = useQueryClient();
  const toast = useToast();
  const undo = useUndo();
  return useMutation({
    mutationFn: ({ tasks, set }: Change) =>
      api<void>('/tasks', 'PATCH', { tasks: tasks.map((task) => ({ id: task.id, ...(typeof set === 'function' ? set(task) : set) })) } satisfies UpdateTasksBody),
    // 바꾸면 줄이 다른 무리로 옮겨 가 이 화면 조각이 사라질 수 있다. 그래도 불리도록 여기에 둔다.
    onSuccess: (_, { tasks, set, message, kind }) => {
      toast(message, undo(tasks, typeof set === 'function' ? set(tasks[0]!) : set, kind));
      // 목록을 다시 읽을 때까지 끝나지 않은 것으로 보아, 고른 값이 잠깐 옛 값으로 돌아가 보이지 않게 한다.
      return refresh(client);
    },
    onError: (error) => {
      toast(messageOf(error));
      void refresh(client);
    },
  });
}

/** 저장하는 동안 보일 값. 저장 중이 아니면 undefined다. */
export function pendingPatch(change: ReturnType<typeof useChangeTasks>): Patch | undefined {
  return change.isPending && typeof change.variables.set === 'object' ? change.variables.set : undefined;
}
