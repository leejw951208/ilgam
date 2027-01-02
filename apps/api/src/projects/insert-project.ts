import { record } from '../common/activity.js';
import type { Tx } from '../db/db.js';
import { projects, projectStatuses, projectTypes } from '../db/schema.js';

const STATUSES = [['todo', '할 일'], ['in_progress', '진행 중'], ['done', '완료']] as const;
const TYPES = [['feature', '기능'], ['bug', '버그'], ['doc', '문서'], ['other', '기타']] as const;

/** 관리자는 모든 프로젝트를 관리하지만 멤버는 아니므로, 만든 관리자를 멤버로 넣지 않는다. */
export async function insertProject(
  tx: Tx,
  values: { name: string; key: string; description?: string; isPublic?: boolean },
  creator: { id: string; name: string },
): Promise<string> {
  const [project] = await tx.insert(projects).values({ ...values, createdBy: creator.id }).returning();
  const projectId = project!.id;
  await tx.insert(projectStatuses).values(STATUSES.map(([kind, name], position) => ({ projectId, kind, name, position })));
  await tx.insert(projectTypes).values(TYPES.map(([kind, name], position) => ({ projectId, kind, name, position })));
  await record(tx, {
    action: 'project.created', actorId: creator.id, projectId, changes: [{ field: 'name', from: null, to: project!.name }],
  });
  return projectId;
}
