import type { Role } from '@ilgam/contract';
import { and, eq } from 'drizzle-orm';
import type { CurrentUser } from '../accounts/sessions.js';
import { forbidden, notFound } from '../common/errors.js';
import type { Executor } from '../db/db.js';
import { projectMembers, projects } from '../db/schema.js';

export const canEdit = (user: CurrentUser, role: Role | null) => user.isAdmin || role !== null;
export const canManage = (user: CurrentUser, role: Role | null) => user.isAdmin || role === 'manager';

/** 볼 수 없는 프로젝트는 있는지도 알리지 않는다(404). 볼 수 있지만 할 수 없으면 403이다. */
export async function projectAccess(db: Executor, user: CurrentUser, projectId: string, need: 'view' | 'edit' | 'manage' = 'view') {
  const [row] = await db
    .select({ project: projects, role: projectMembers.role })
    .from(projects)
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, user.id)))
    .where(eq(projects.id, projectId));
  if (!row || !(canEdit(user, row.role) || row.project.isPublic)) throw notFound();
  if (need === 'edit' && !canEdit(user, row.role)) throw forbidden();
  if (need === 'manage' && !canManage(user, row.role)) throw forbidden();
  return row;
}
