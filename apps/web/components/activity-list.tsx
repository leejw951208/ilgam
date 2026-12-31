'use client';

import type { Activity, Change } from '@ilgam/contract';
import { formatDate, formatWhen } from '@/lib/dates';
import { useActivities, useMe } from '@/lib/queries';
import { useToday } from '@/lib/use-today';
import { Avatar, Icon } from './marks';
import { Loadable, MoreButton } from './ui';

const ACTIONS: Record<string, string> = {
  'task.created': '업무를 등록했습니다',
  'task.deleted': '업무를 휴지통으로 옮겼습니다',
  'task.restored': '휴지통의 업무를 되돌렸습니다',
  'task.purged': '업무를 완전히 삭제했습니다',
  'file.added': '파일을 붙였습니다',
  'file.removed': '붙인 파일을 지웠습니다',
  'status.created': '상태를 추가했습니다',
  'status.renamed': '상태 이름을 바꿨습니다',
  'status.reordered': '상태 순서를 바꿨습니다',
  'status.deleted': '상태를 제거했습니다',
  'type.created': '유형을 추가했습니다',
  'type.renamed': '유형 이름을 바꿨습니다',
  'type.deleted': '유형을 제거했습니다',
  'bundle.created': '묶음을 만들었습니다',
  'bundle.deleted': '묶음을 삭제했습니다',
  'project.created': '프로젝트를 만들었습니다',
  'project.archived': '프로젝트를 보관했습니다',
  'project.restored': '보관한 프로젝트를 되돌렸습니다',
  'project.purged': '프로젝트를 완전히 삭제했습니다',
  'project.member_added': '멤버를 넣었습니다',
  'project.member_role_changed': '역할을 바꿨습니다',
  'project.member_removed': '멤버를 뺐습니다',
  'slack.connected': 'Slack 알림을 연결했습니다',
  'slack.changed': 'Slack 웹훅 주소를 바꿨습니다',
  'slack.removed': 'Slack 알림을 끊었습니다',
  'token.created': '개인 토큰을 만들었습니다',
  'token.deleted': '개인 토큰을 끊었습니다',
  'user.joined': '가입했습니다',
  'user.renamed': '이름을 바꿨습니다',
  'user.removed': '멤버를 내보냈습니다',
  'invite.created': '초대 링크를 만들었습니다',
  'invite.canceled': '초대를 취소했습니다',
  'reset.created': '재설정 링크를 만들었습니다',
  'holiday.created': '임시공휴일을 추가했습니다',
  'holiday.deleted': '임시공휴일을 지웠습니다',
  'password.reset': '비밀번호를 재설정했습니다',
};
const FIELDS: Record<string, string> = {
  title: '제목', description: '설명', type: '유형', status: '상태', bundle: '묶음', assignee: '담당자', dueDate: '마감일',
  order: '순서', moved: '옮긴 업무',
  name: '이름', key: '키', visibility: '공개 범위', member: '멤버', role: '역할', user: '대상', project: '프로젝트', holiday: '날짜', file: '파일', tasks: '함께 지운 업무 수',
};

/** 하나만 바꿨을 때 "상태를 바꿨습니다"처럼 쓴다. */
const OBJECT: Record<string, string> = {
  title: '제목을', description: '설명을', type: '유형을', status: '상태를', bundle: '묶음을', assignee: '담당자를', dueDate: '마감일을',
  name: '이름을', key: '키를', visibility: '공개 범위를', role: '역할을',
};

const show = (change: Change, value: string | null) =>
  value === null || value === '' ? '없음' : change.field === 'dueDate' ? formatDate(value) : value;

const Texts = ({ change }: { change: Change }) => (
  <div className="mt-1 grid gap-2">
    <p className="rounded bg-mist p-2 whitespace-pre-wrap"><b>이전</b>{'\n'}{show(change, change.from)}</p>
    <p className="rounded bg-mist p-2 whitespace-pre-wrap"><b>이후</b>{'\n'}{show(change, change.to)}</p>
  </div>
);

function ChangeLine({ change }: { change: Change }) {
  const label = FIELDS[change.field] ?? change.field;
  if (change.field === 'description') return <details><summary>설명을 바꿨습니다</summary><Texts change={change} /></details>;
  if (change.from === null && change.field !== 'assignee' && change.field !== 'dueDate') return <p>{label}: {show(change, change.to)}</p>;
  if (change.from === change.to || ((change.field === 'member' || change.field === 'holiday' || change.field === 'file') && change.to === null)) return <p>{label}: {show(change, change.from)}</p>;
  return <p>{label}: {show(change, change.from)} → {show(change, change.to)}</p>;
}

/** 하나만 바뀐 이력은 무엇이 바뀌었는지를 문장에 쓰고, 아래에 이전 값과 새 값만 보인다. */
function OneChange({ change }: { change: Change }) {
  if (change.field === 'description') return <details><summary>바뀐 내용 보기</summary><Texts change={change} /></details>;
  return (
    <p className="flex flex-wrap items-center gap-x-[7px] text-muted">
      <span>{show(change, change.from)}</span>
      <span className="sr-only">에서</span>
      <Icon name="arrow" className="size-3.5" />
      <span className="font-semibold text-ink">{show(change, change.to)}</span>
    </p>
  );
}

function Item({ activity, today, fresh }: { activity: Activity; today: string; fresh: boolean }) {
  const known = ACTIONS[activity.action];
  const one = !known && activity.changes.length === 1 ? activity.changes[0] : undefined;
  const object = one && OBJECT[one.field];
  const actor = activity.actor?.name;
  return (
    <li className={`grid gap-x-2.5 py-[7px] leading-[22px] sm:grid-cols-[98px_22px_minmax(0,1fr)] ${fresh ? '-mx-2 rounded bg-now-soft px-2' : ''}`}>
      <time className="text-quiet" dateTime={activity.createdAt}>{formatWhen(activity.createdAt, today)}</time>
      <span className="hidden sm:block">{actor && <Avatar name={actor} />}</span>
      <div className="min-w-0">
        {activity.project && <p className="text-[13px] text-muted">{activity.project.name}</p>}
        <p>{fresh && <span className="sr-only">새 소식: </span>}{actor ? <><b className="font-semibold">{actor}</b> 님이 </> : '서버 명령으로 '}{known ?? (object ? `${object} 바꿨습니다` : '내용을 고쳤습니다')}</p>
        {one && object ? <OneChange change={one} /> : activity.changes.map((change, i) => <ChangeLine key={i} change={change} />)}
      </div>
    </li>
  );
}

/** newAfter를 주면 그 번호 뒤에 생긴, 다른 사람이 바꾼 이력을 새 소식으로 칠한다. */
export function ActivityList({ path, newAfter }: { path: string; newAfter?: number }) {
  const query = useActivities(path);
  const { data: me } = useMe();
  const fresh = (a: Activity) => newAfter !== undefined && Number(a.id) > newAfter && a.actor?.id !== me?.id;
  const today = useToday();
  return (
    <Loadable query={query}>
      {query.data?.length ? <ul>{query.data.map((a) => <Item key={a.id} activity={a} today={today} fresh={fresh(a)} />)}</ul> : <p className="text-muted">아직 이력이 없습니다.</p>}
      <MoreButton query={query} />
    </Loadable>
  );
}
