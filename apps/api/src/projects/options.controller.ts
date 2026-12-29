import { type Change, optionBody, type OptionBody, type ProjectOption, removeOptionQuery, reorderBody, type StatusKind } from '@ilgam/contract';
import { Body, Controller, Delete, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { record } from '../common/activity.js';
import { invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Tx } from '../db/db.js';
import { activityLogs, projects, projectStatuses, projectTypes, tasks } from '../db/schema.js';
import { statusDates } from '../tasks/tasks.controller.js';
import { projectAccess } from './access.js';

type Which = 'status' | 'type';
type Row = typeof projectStatuses.$inferSelect;
const MAX_CUSTOM = 20;
const TEXT = {
  status: { same: '같은 이름의 상태가 있습니다.', full: '상태는 20개까지 추가할 수 있습니다.', basic: '기본 상태는 바꾸거나 제거할 수 없습니다.', move: '옮길 상태를 고르세요.' },
  type: { same: '같은 이름의 유형이 있습니다.', full: '유형은 20개까지 추가할 수 있습니다.', basic: '기본 유형은 바꾸거나 제거할 수 없습니다.', move: '옮길 유형을 고르세요.' },
};
// 두 표는 열이 같아서 상태 표의 타입으로 함께 다룬다.
const tableOf = (which: Which) => (which === 'status' ? projectStatuses : projectTypes) as typeof projectStatuses;
const isMiddle = (row: Row) => row.kind !== 'todo' && row.kind !== 'done';
const toOption = (row: Row): ProjectOption => ({ id: row.id, name: row.name, kind: row.kind });

/** 프로젝트 관리자가 상태와 유형을 추가하고, 이름을 바꾸고, 제거한다. 기본 상태와 유형은 그대로 둔다. */
@Controller('projects/:projectId')
export class OptionsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post('statuses')
  addStatus(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(optionBody)) body: OptionBody) {
    return this.add('status', user, projectId, body.name);
  }

  @Post('types')
  addType(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(optionBody)) body: OptionBody) {
    return this.add('type', user, projectId, body.name);
  }

  @Patch('statuses/:id')
  renameStatus(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(optionBody)) body: OptionBody,
  ) {
    return this.rename('status', user, projectId, id, body.name);
  }

  @Patch('types/:id')
  renameType(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(optionBody)) body: OptionBody,
  ) {
    return this.rename('type', user, projectId, id, body.name);
  }

  /** 할 일과 완료 사이에 놓이는 상태(진행 중과 추가한 상태)의 순서. 할 일은 맨 앞, 완료는 맨 뒤에 고정이다. */
  @Put('statuses/order')
  @HttpCode(204)
  async reorder(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(reorderBody)) body: { ids: string[] },
  ): Promise<void> {
    await this.change(user, projectId, async (tx) => {
      const rows = await this.rows(tx, 'status', projectId);
      const middle = rows.filter(isMiddle);
      const next = body.ids.map((id) => middle.find((row) => row.id === id));
      if (next.length !== middle.length || new Set(body.ids).size !== middle.length || next.includes(undefined)) {
        throw invalid({ ids: '상태 목록이 바뀌었습니다. 화면을 새로 고친 뒤 다시 해 보세요.' });
      }
      await this.arrange(tx, rows, next as Row[]);
      const list = (items: Row[]) => items.map((row) => row.name).join(', ');
      await record(tx, { action: 'status.reordered', actorId: user.id, projectId, changes: [{ field: 'order', from: list(middle), to: list(next as Row[]) }] });
    });
  }

  @Delete('statuses/:id')
  @HttpCode(204)
  removeStatus(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(removeOptionQuery)) query: { moveTo?: string },
  ) {
    return this.remove('status', user, projectId, id, query.moveTo);
  }

  @Delete('types/:id')
  @HttpCode(204)
  removeType(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(removeOptionQuery)) query: { moveTo?: string },
  ) {
    return this.remove('type', user, projectId, id, query.moveTo);
  }

  /** 프로젝트를 잠가 상태와 유형을 한 번에 한 사람만 바꾸게 한다. */
  private async change<T>(user: CurrentUser, projectId: string, run: (tx: Tx) => Promise<T>): Promise<T> {
    await projectAccess(this.db, user, projectId, 'manage');
    return this.db.transaction(async (tx) => {
      await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for('update');
      return run(tx);
    });
  }

  private rows(tx: Tx, which: Which, projectId: string): Promise<Row[]> {
    const table = tableOf(which);
    return tx.select().from(table).where(eq(table.projectId, projectId)).orderBy(asc(table.position));
  }

  /** 할 일, 사이에 놓이는 상태, 완료 순으로 자리를 다시 매긴다. */
  private async arrange(tx: Tx, rows: Row[], middle = rows.filter(isMiddle)): Promise<void> {
    const ordered = [...rows.filter((row) => row.kind === 'todo'), ...middle, ...rows.filter((row) => row.kind === 'done')];
    for (const [position, row] of ordered.entries()) {
      if (row.position !== position) await tx.update(projectStatuses).set({ position }).where(eq(projectStatuses.id, row.id));
    }
  }

  private add(which: Which, user: CurrentUser, projectId: string, name: string): Promise<ProjectOption> {
    const table = tableOf(which);
    return this.change(user, projectId, async (tx) => {
      const rows = await this.rows(tx, which, projectId);
      if (rows.filter((row) => row.kind === 'custom').length >= MAX_CUSTOM) throw invalid({ name: TEXT[which].full });
      if (rows.some((row) => row.name === name)) throw invalid({ name: TEXT[which].same });
      const position = Math.max(...rows.map((row) => row.position)) + 1;
      const [row] = await tx.insert(table).values({ projectId, kind: 'custom', name, position }).returning();
      if (which === 'status') await this.arrange(tx, [...rows, row!]);
      await record(tx, { action: `${which}.created`, actorId: user.id, projectId, changes: [{ field: 'name', from: null, to: name }] });
      return toOption(row!);
    });
  }

  private rename(which: Which, user: CurrentUser, projectId: string, id: string, name: string): Promise<ProjectOption> {
    const table = tableOf(which);
    return this.change(user, projectId, async (tx) => {
      const rows = await this.rows(tx, which, projectId);
      const row = rows.find((item) => item.id === id);
      if (!row) throw notFound();
      if (row.kind !== 'custom') throw invalid({ name: TEXT[which].basic });
      if (rows.some((item) => item.name === name && item.id !== id)) throw invalid({ name: TEXT[which].same });
      if (row.name !== name) {
        await tx.update(table).set({ name }).where(eq(table.id, id));
        await record(tx, { action: `${which}.renamed`, actorId: user.id, projectId, changes: [{ field: 'name', from: row.name, to: name }] });
      }
      return toOption({ ...row, name });
    });
  }

  /** 업무가 남아 있으면 moveTo로 옮긴 뒤 제거한다. 옮긴 업무마다 이력을 남긴다. */
  private remove(which: Which, user: CurrentUser, projectId: string, id: string, moveTo?: string): Promise<void> {
    const table = tableOf(which);
    const column = which === 'status' ? tasks.statusId : tasks.typeId;
    return this.change(user, projectId, async (tx) => {
      const rows = await this.rows(tx, which, projectId);
      const row = rows.find((item) => item.id === id);
      if (!row) throw notFound();
      if (row.kind !== 'custom') throw invalid({ id: TEXT[which].basic });
      const used = await tx.select({ id: tasks.id }).from(tasks).where(eq(column, id));
      const changes: Change[] = [{ field: 'name', from: row.name, to: null }];
      if (used.length) {
        const target = rows.find((item) => item.id === moveTo && item.id !== id);
        if (!target) throw invalid({ moveTo: `업무가 ${used.length}개 남아 있습니다. ${TEXT[which].move}` });
        const now = new Date();
        const set = which === 'status' ? { statusId: target.id, ...statusDates('custom', target.kind as StatusKind, now) } : { typeId: target.id };
        await tx.update(tasks).set({ ...set, updatedAt: now }).where(eq(column, id));
        await tx.insert(activityLogs).values(used.map((task) => ({
          action: 'task.updated', actorId: user.id, projectId, taskId: task.id, changes: [{ field: which, from: row.name, to: target.name }],
        })));
        changes.push({ field: 'moved', from: `${used.length}개`, to: target.name });
      }
      await tx.delete(table).where(eq(table.id, id));
      if (which === 'status') await this.arrange(tx, rows.filter((item) => item.id !== id));
      await record(tx, { action: `${which}.deleted`, actorId: user.id, projectId, changes });
    });
  }
}
