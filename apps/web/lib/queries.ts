import type {
  Activity, ApiToken, ArchivedProject, BoardSummary, BundleList, UserProject, Comment, TaskFile, Unread, CreateTaskBody, DueRange, Holiday, Invite, Me, MyCounts, Page, ProjectBundles, ProjectDetail, ProjectSummary, Task, UpdateTaskBody, User,
} from '@ilgam/contract';
import { type InfiniteData, keepPreviousData, queryOptions, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me') });

export const useProjects = () =>
  useQuery({ queryKey: ['projects'], queryFn: () => api<Page<ProjectSummary>>('/projects'), select: (page) => page.items });

/** 업무를 등록할 수 있는 프로젝트와, 따로 고르지 않았을 때 쓸 프로젝트(마지막에 등록한 곳) */
export function useEditableProjects() {
  const { data: me } = useMe();
  const { data: projects } = useProjects();
  const editable = projects?.filter((project) => project.canEdit);
  return { editable, home: editable?.find((project) => project.id === me?.lastProjectId) ?? editable?.[0] };
}

const projectOptions = (id: string | undefined) => queryOptions({ queryKey: ['projects', id], queryFn: () => api<ProjectDetail>(`/projects/${id}`), enabled: !!id });
export const useProject = (id: string | undefined) => useQuery(projectOptions(id));

/** 여러 프로젝트의 상태와 멤버. 하나라도 아직 읽지 못했으면 undefined다. */
export const useProjectDetails = (ids: string[]) =>
  useQueries({ queries: ids.map(projectOptions), combine: (results) => (results.every((result) => result.data) ? results.map((result) => result.data!) : undefined) });

/** 내가 만든 개인 토큰. 토큰 값은 들어 있지 않다. */
export const useTokens = () => useQuery({ queryKey: ['tokens'], queryFn: () => api<Page<ApiToken>>('/tokens'), select: (page) => page.items });

/** 보관한 프로젝트. 관리자만 볼 수 있다. */
export const useArchivedProjects = (enabled: boolean) =>
  useQuery({ queryKey: ['projects', 'archived'], queryFn: () => api<Page<ArchivedProject>>('/projects/archived'), select: (page) => page.items, enabled });

/** 멤버 한 사람에게 지정된 프로젝트와 역할. 관리자만 볼 수 있다. */
export const useUserProjects = (userId: string) =>
  useQuery({ queryKey: ['users', userId, 'projects'], queryFn: () => api<Page<UserProject>>(`/users/${userId}/projects`), select: (page) => page.items });

export const useUsers = (enabled: boolean) =>
  useQuery({ queryKey: ['users'], queryFn: () => api<Page<User>>('/users'), select: (page) => page.items, enabled });

export const useInvites = () =>
  useQuery({ queryKey: ['invites'], queryFn: () => api<Page<Invite>>('/invites'), select: (page) => page.items });

/** 관리자가 추가한 임시공휴일 */
export const useHolidays = () =>
  useQuery({ queryKey: ['holidays'], queryFn: () => api<Page<Holiday>>('/holidays'), select: (page) => page.items, staleTime: 10 * 60_000 });

/** 목록에서 이미 읽은 업무면 그 내용을 먼저 보이고 새로 읽는다. 업무를 차례로 넘길 때 상세가 비었다 차지 않는다. */
export const useTask = (id: string) => {
  const client = useQueryClient();
  return useQuery({
    queryKey: ['tasks', 'detail', id],
    queryFn: () => api<Task>(`/tasks/${id}`),
    placeholderData: () => {
      for (const [, data] of client.getQueriesData<Partial<InfiniteData<Page<Task>>>>({ queryKey: ['tasks', 'list'] })) {
        for (const page of data?.pages ?? []) {
          const found = page.items.find((task) => task.id === id);
          if (found) return found;
        }
      }
      return undefined;
    },
  });
};

/** 다음 쪽을 읽는 사이에 다른 사람이 순서를 바꾸면 같은 항목이 두 쪽에 올 수 있어 id로 한 번만 남긴다. */
function usePages<T extends { id: string }>(key: unknown[], path: string, keep = false, enabled = true) {
  return useInfiniteQuery({
    queryKey: key,
    enabled,
    queryFn: ({ pageParam }) => api<Page<T>>(path + (pageParam ? `${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(pageParam)}` : '')),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
    select: (data) => [...new Map(data.pages.flatMap((page) => page.items).map((item) => [item.id, item])).values()],
    // 조건을 바꾸는 동안 목록이 비었다가 차지 않게 하려면 keep을 준다.
    ...(keep && { placeholderData: keepPreviousData }),
  });
}

/** 현황판을 거르는 조건. none은 묶음에 넣지 않았거나 담당자가 없는 업무다. */
export interface BoardFilter { bundleId?: string; assigneeId?: string; typeIds?: string[] }

const boardParams = ({ bundleId, assigneeId, typeIds }: BoardFilter) => {
  const params = new URLSearchParams();
  if (bundleId) params.set('bundleId', bundleId);
  if (assigneeId) params.set('assigneeId', assigneeId);
  if (typeIds?.length) params.set('typeIds', typeIds.join(','));
  return params;
};

/** 현황판의 칸별, 사람별, 유형별 업무 수. 업무가 바뀌면 함께 새로 읽도록 업무 목록과 같은 열쇠 아래에 둔다. */
export const useBoardSummary = (projectId: string, filter: BoardFilter) => {
  const query = boardParams(filter).toString();
  return useQuery({
    queryKey: ['tasks', 'list', 'board', projectId, query],
    queryFn: () => api<BoardSummary>(`/projects/${projectId}/board${query && `?${query}`}`),
    // 조건을 바꾸는 동안 숫자가 비었다가 차지 않게 한다.
    placeholderData: keepPreviousData,
  });
};

/** 프로젝트에서 묶어 보는 업무 한 무리를 50건씩 읽는다. 상태를 주면 그 칸을 놓인 순서대로, 아니면 조건에 맞는 남은 업무를 마감일 순으로 준다. */
export const useGroup = (projectId: string, filter: BoardFilter, statusId?: string, enabled = true) => {
  const params = boardParams(filter);
  params.set('projectId', projectId);
  if (statusId) params.set('column', statusId);
  return usePages<Task>(['tasks', 'list', statusId ? 'column' : 'group', params.toString()], `/tasks?${params}`, true, enabled);
};

/** 묶음과 묶음별 업무 수. 업무가 바뀌면 수도 바뀌므로 업무 목록과 같은 열쇠 아래에 둔다. */
export const useBundles = (projectId: string | undefined) =>
  useQuery({ queryKey: ['tasks', 'list', 'bundles', projectId], queryFn: () => api<BundleList>(`/projects/${projectId}/bundles`), enabled: !!projectId });

/** 볼 수 있는 모든 프로젝트의 묶음과 업무 수. 왼쪽 메뉴에 쓴다. */
export const useAllBundles = () =>
  useQuery({
    queryKey: ['tasks', 'list', 'bundles'], queryFn: () => api<Page<ProjectBundles>>('/projects/bundles'),
    select: (page) => new Map(page.items.map((list) => [list.projectId, list])),
  });

/** 내가 맡은 남은 업무를 마감별로 센 수. 날짜가 바뀌면 다시 센다. */
export const useMyCounts = (today: string) =>
  useQuery({ queryKey: ['tasks', 'list', 'mine', today], queryFn: () => api<MyCounts>('/tasks/mine'), placeholderData: keepPreviousData });

/** 내가 맡은 업무. due는 서버가 그날의 날짜로 거르므로 날짜가 바뀌면 다시 읽는다. */
export const useMyTasks = (due: DueRange | undefined, done: boolean, today: string) => {
  const query = new URLSearchParams({ assignee: 'me', ...(due && { due }), done: String(done) });
  return usePages<Task>(['tasks', 'list', 'my', query.toString(), due ? today : ''], `/tasks?${query}`);
};

/** 볼 수 있는 모든 프로젝트에서 찾은 업무. query는 /tasks/search에 붙이는 조건이다. 업무가 바뀌면 함께 새로 읽도록 업무 목록과 같은 열쇠 아래에 둔다. */
export const useSearch = (query: string) => usePages<Task>(['tasks', 'list', 'search', query], `/tasks/search${query && `?${query}`}`, true);

/** 내가 볼 수 있는 모든 프로젝트의 새 소식 수. 다른 사람이 바꾼 것을 알 수 있게 1분마다 다시 읽는다. */
export const useUnread = () =>
  useQuery({ queryKey: ['activities', '/news', 'unread'], queryFn: () => api<Unread>('/news/unread'), refetchInterval: 60_000 });

/** path 예: /activities, /projects/:id/activities, /tasks/:id/activities */
export const useActivities = (path: string) => usePages<Activity>(['activities', path], path);

/** 업무의 댓글. 최근에 쓴 것부터 50건씩 읽는다. 쓰거나 지우면 업무의 댓글 수도 바뀌므로 업무와 같은 열쇠 아래에 둔다. */
export const useComments = (taskId: string) => usePages<Comment>(['tasks', 'comments', taskId], `/tasks/${taskId}/comments`);

/** 업무에 붙인 파일. 올리거나 지우면 업무의 파일 수도 바뀌므로 업무와 같은 열쇠 아래에 둔다. */
export const useFiles = (taskId: string) =>
  useQuery({ queryKey: ['tasks', 'files', taskId], queryFn: () => api<Page<TaskFile>>(`/tasks/${taskId}/files`), select: (page) => page.items });

export function useCreateTask() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTaskBody) => api<Task>('/tasks', 'POST', body),
    onSuccess: (task) => {
      client.setQueryData<Me>(['me'], (me) => me && { ...me, lastProjectId: task.project.id });
      // 기다리면 목록을 다시 읽을 때까지 등록이 끝나지 않은 것으로 보인다.
      void client.invalidateQueries({ queryKey: ['tasks', 'list'] });
    },
  });
}

export function useUpdateTask(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateTaskBody) => api<Task>(`/tasks/${id}`, 'PATCH', body),
    onSuccess: (task) => {
      client.setQueryData(['tasks', 'detail', id], task);
      void client.invalidateQueries({ queryKey: ['activities', `/tasks/${id}/activities`] });
      void client.invalidateQueries({ queryKey: ['tasks', 'list'] });
    },
  });
}

/** 현황판에서 카드를 다른 칸이나 다른 자리로 옮긴다. 목록을 다시 읽을 때까지 끝나지 않은 것으로 본다. */
export function useMoveTask() {
  const client = useQueryClient();
  return useMutation({
    // from은 옮기기 전의 칸이다. 서버에는 보내지 않고, 다시 읽을 칸을 고르는 데만 쓴다.
    mutationFn: ({ id, from: _from, ...body }: { id: string; from: string; statusId?: string; beforeId?: string | null; afterId?: string }) =>
      api<Task>(`/tasks/${id}`, 'PATCH', body),
    onSuccess: (task, { from }) => {
      client.setQueryData(['tasks', 'detail', task.id], task);
      void client.invalidateQueries({ queryKey: ['activities', `/tasks/${task.id}/activities`] });
      // 카드가 떠난 칸과 들어간 칸만 다시 읽는다. 개수와 다른 목록은 모두 다시 읽는다.
      const touched = [from, task.status.id].map((statusId) => `column=${statusId}`);
      return client.invalidateQueries({
        queryKey: ['tasks', 'list'],
        predicate: ({ queryKey }) => queryKey[2] !== 'column' || touched.some((part) => String(queryKey[3]).includes(part)),
      });
    },
    // 실패했다면 화면이 낡았을 수 있다(다른 사람이 기준 카드를 옮긴 경우 등). 다시 읽어 맞춘다.
    onError: () => client.invalidateQueries({ queryKey: ['tasks', 'list'] }),
  });
}

export const useTrash = (projectId: string) =>
  usePages<Task>(['tasks', 'list', 'trash', projectId], `/tasks?projectId=${projectId}&deleted=true`);

/** 휴지통으로 옮긴다. */
export function useRemoveTask() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/tasks/${id}`, 'DELETE'),
    // 방금 지운 업무의 상세는 다시 읽지 않는다. 읽으면 "찾을 수 없습니다"가 잠깐 보인다.
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['tasks', 'list'] });
      void client.invalidateQueries({ queryKey: ['activities'] });
    },
  });
}
export const useRestoreTask = () => useSave((id: string) => api<Task>(`/tasks/${id}/restore`, 'POST'), 'tasks');
export const usePurgeTask = () => useSave((id: string) => api<void>(`/tasks/${id}/permanent`, 'DELETE'), 'tasks');

/** 저장한 뒤 key로 시작하는 조회를 모두 새로 읽는다. */
export function useSave<Body = void, Result = void>(request: (body: Body) => Promise<Result>, ...keys: string[]) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => Promise.all([...keys, 'activities'].map((key) => client.invalidateQueries({ queryKey: [key] }))),
  });
}
