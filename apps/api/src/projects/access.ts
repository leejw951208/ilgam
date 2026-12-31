import type { Role } from '@ilgam/contract';
import { and, eq } from 'drizzle-orm';
import type { CurrentUser } from '../accounts/sessions.js';
import { forbidden, notFound } from '../common/errors.js';
import type { Executor, Tx } from '../db/db.js';
import { projectMembers, projects } from '../db/schema.js';

export const canEdit = (user: CurrentUser, role: Role | null) => user.isAdmin || role !== null;
export const canManage = (user: CurrentUser, role: Role | null) => user.isAdmin || role === 'manager';

/**
 * 업무를 쓰는 요청은 'use'로, 상태·유형·묶음을 없애거나 바꾸는 요청은 'change'로 프로젝트를 잡는다.
 * 'use'끼리는 함께 진행하고 'change'는 혼자 진행하므로, 업무가 방금 없어진 상태나 묶음을 가리키는 일이 없다.
 * 다른 행보다 먼저 잡아야 서로 기다리다 멈추지 않는다.
 */
export async function lockProject(tx: Tx, projectId: string, mode: 'use' | 'change'): Promise<void> {
  await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for(mode === 'change' ? 'update' : 'key share');
}

/** 볼 수 없는 프로젝트는 있는지도 알리지 않는다(404). 볼 수 있지만 할 수 없으면 403이다. 보관한 프로젝트는 관리자에게도 없는 것으로 본다. */
export async function projectAccess(db: Executor, user: CurrentUser, projectId: string, need: 'view' | 'edit' | 'manage' = 'view') {
  const [row] = await db
    .select({ project: projects, role: projectMembers.role })
    .from(projects)
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
    .where(eq(projects.id, projectId));
  if (!row || row.project.archivedAt || !(canEdit(user, row.role) || row.project.isPublic)) throw notFound();
  if (need === 'edit' && !canEdit(user, row.role)) throw forbidden();
  if (need === 'manage' && !canManage(user, row.role)) throw forbidden();
  return row;
}
