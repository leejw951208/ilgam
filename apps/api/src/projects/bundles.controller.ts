import {
  type Bundle, bundleBody, type BundleBody, type BundleList, type Change, type StatusCounts, updateBundleBody, type UpdateBundleBody,
} from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { TokenAllowed, User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { record, recordMany } from '../common/activity.js';
import { invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Executor, isUniqueViolation } from '../db/db.js';
import { bundles, projectStatuses, tasks } from '../db/schema.js';
import { lockProject, projectAccess } from './access.js';

const KINDS = ['todo', 'in_progress', 'custom', 'done'] as const;
const empty = (): StatusCounts => ({ todo: 0, in_progress: 0, custom: 0, done: 0 });
const toBundle = (row: typeof bundles.$inferSelect, counts: StatusCounts = empty()): Bundle => ({
  id: row.id, name: row.name, description: row.description, counts,
});
const sameName = () => invalid({ name: '같은 이름의 묶음이 있습니다.' });

/** 묶음별(null은 묶음 없음) 상태 종류별 업무 수. 휴지통의 업무는 세지 않는다. */
async function countByBundle(db: Executor, projectId: string, bundleId?: string): Promise<Map<string | null, StatusCounts>> {
  const rows = await db
    .select({ bundleId: tasks.bundleId, kind: projectStatuses.kind, n: count() })
    .from(tasks).innerJoin(projectStatuses, eq(projectStatuses.id, tasks.statusId))
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.deletedAt), bundleId ? eq(tasks.bundleId, bundleId) : undefined))
    .groupBy(tasks.bundleId, projectStatuses.kind);
  const counts = new Map<string | null, StatusCounts>();
  for (const { bundleId: key, kind, n } of rows) {
    if (!counts.has(key)) counts.set(key, empty());
    counts.get(key)![kind] += n;
  }
  return counts;
}

/** 묶음은 업무를 고칠 수 있는 멤버가 만들고, 고치고, 삭제한다. */
@Controller('projects/:projectId/bundles')
export class BundlesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @TokenAllowed()
  @Get()
  async list(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string): Promise<BundleList> {
    await projectAccess(this.db, user, projectId);
    const [rows, counts] = await Promise.all([
      this.db.select().from(bundles).where(eq(bundles.projectId, projectId)).orderBy(asc(bundles.createdAt), asc(bundles.id)),
      countByBundle(this.db, projectId),
    ]);
    const all = empty();
    for (const each of counts.values()) for (const kind of KINDS) all[kind] += each[kind];
    return { items: rows.map((row) => toBundle(row, counts.get(row.id))), all, none: counts.get(null) ?? empty() };
  }

  /** 지우지 않고 더하기만 하는 일이라 개인 토큰으로도 만들 수 있다. 고치기와 삭제는 화면에서만 한다. */
  @TokenAllowed()
  @Post()
  async create(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(bundleBody)) body: BundleBody,
  ): Promise<Bundle> {
    try {
      return await this.db.transaction(async (tx) => {
        // 만드는 사이에 프로젝트가 보관되거나 지워지지 않게 잡는다.
        await lockProject(tx, projectId, 'use');
        await projectAccess(tx, user, projectId, 'edit');
        const [row] = await tx.insert(bundles).values({ projectId, name: body.name, description: body.description, createdBy: user.id }).returning();
        await record(tx, { action: 'bundle.created', actorId: user.id, projectId, changes: [{ field: 'name', from: null, to: row!.name }] });
        return toBundle(row!);
      });
    } catch (error) {
      throw isUniqueViolation(error) ? sameName() : error;
    }
  }

  @Patch(':id')
  async update(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(updateBundleBody)) body: UpdateBundleBody,
  ): Promise<Bundle> {
    try {
      return await this.db.transaction(async (tx) => {
        await projectAccess(tx, user, projectId, 'edit');
        // 잠근 뒤 읽어야 이력의 이전 값이 실제 이전 값과 같다.
        const [before] = await tx.select().from(bundles).where(and(eq(bundles.projectId, projectId), eq(bundles.id, id))).for('update');
        if (!before) throw notFound();
        const changes: Change[] = [];
        if (body.name !== undefined && body.name !== before.name) changes.push({ field: 'name', from: before.name, to: body.name });
        if (body.description !== undefined && body.description !== before.description) {
          changes.push({ field: 'description', from: before.description, to: body.description });
        }
        let row = before;
        if (changes.length) {
          const [updated] = await tx.update(bundles).set(body).where(eq(bundles.id, id)).returning();
          row = updated!;
          await record(tx, { action: 'bundle.updated', actorId: user.id, projectId, changes });
        }
        return toBundle(row, (await countByBundle(tx, projectId, id)).get(id));
      });
    } catch (error) {
      throw isUniqueViolation(error) ? sameName() : error;
    }
  }

  /** 묶음만 없앤다. 속한 업무는 남고 묶음 없음이 된다. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      // 그동안 업무가 이 묶음에 새로 들어오지 않게 프로젝트를 먼저 잡는다.
      await lockProject(tx, projectId, 'change');
      await projectAccess(tx, user, projectId, 'edit');
      const [bundle] = await tx.select().from(bundles).where(and(eq(bundles.projectId, projectId), eq(bundles.id, id)));
      if (!bundle) throw notFound();
      // 휴지통의 업무도 이 묶음을 가리키므로 함께 비운다.
      const moved = await tx.update(tasks).set({ bundleId: null, updatedAt: new Date() }).where(eq(tasks.bundleId, id)).returning({ id: tasks.id });
      await recordMany(tx, moved.map((task) => ({
        action: 'task.updated', actorId: user.id, projectId, taskId: task.id, changes: [{ field: 'bundle', from: bundle.name, to: null }],
      })));
      await tx.delete(bundles).where(eq(bundles.id, id));
      await record(tx, { action: 'bundle.deleted', actorId: user.id, projectId, changes: [{ field: 'name', from: bundle.name, to: null }] });
    });
  }
}
