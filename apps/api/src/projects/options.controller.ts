import { type Change, optionBody, type OptionBody, type ProjectOption, removeOptionQuery, reorderBody, type StatusKind, type TypeKind } from '@ilgam/contract';
import { Body, Controller, Delete, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { and, asc, eq, isNull, min, sql } from 'drizzle-orm';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { record, recordMany } from '../common/activity.js';
import { invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Tx } from '../db/db.js';
import { projectStatuses, projectTypes, tasks } from '../db/schema.js';
import { ORDER_GAP, statusDates } from '../tasks/tasks.controller.js';
import { lockProject, projectAccess } from './access.js';
import { plain, SlackService } from './slack.service.js';

const MAX_CUSTOM = 20;

interface Option { id: string; name: string; position: number; kind: StatusKind | TypeKind }

/** 상태와 유형은 하는 일이 같고 표만 다르다. 표를 다루는 부분만 따로 두고 나머지는 함께 쓴다. */
interface Options<Row extends Option> {
  name: 'status' | 'type';
  text: { same: string; full: string; basic: string; move: string };
  rows(tx: Tx, projectId: string): Promise<Row[]>;
  add(tx: Tx, projectId: string, name: string, position: number): Promise<Row>;
  rename(tx: Tx, id: string, name: string): Promise<void>;
  drop(tx: Tx, id: string): Promise<void>;
  /** 이것을 가리키는 업무. 휴지통의 업무도 들어 있다. */
  used(tx: Tx, id: string): Promise<{ id: string; deletedAt: Date | null }[]>;
  /** 이것을 가리키던 업무를 모두 target으로 옮긴다. */
  move(tx: Tx, projectId: string, id: string, target: Row, now: Date): Promise<void>;
  /** 추가하거나 제거한 뒤 자리를 다시 매긴다. */
  arrange(tx: Tx, rows: Row[]): Promise<void>;
}

type Status = typeof projectStatuses.$inferSelect;
const isMiddle = (row: Status) => row.kind !== 'todo' && row.kind !== 'done';

/** 할 일, 사이에 놓이는 상태, 완료 순으로 자리를 다시 매긴다. */
async function arrangeStatuses(tx: Tx, rows: Status[], middle = rows.filter(isMiddle)): Promise<void> {
  const ordered = [...rows.filter((row) => row.kind === 'todo'), ...middle, ...rows.filter((row) => row.kind === 'done')];
  for (const [position, row] of ordered.entries()) {
    if (row.position !== position) await tx.update(projectStatuses).set({ position }).where(eq(projectStatuses.id, row.id));
  }
}

const STATUS: Options<Status> = {
  name: 'status',
  text: { same: '같은 이름의 상태가 있습니다.', full: '상태는 20개까지 추가할 수 있습니다.', basic: '기본 상태는 바꾸거나 제거할 수 없습니다.', move: '옮길 상태를 고르세요.' },
  rows: (tx, projectId) => tx.select().from(projectStatuses).where(eq(projectStatuses.projectId, projectId)).orderBy(asc(projectStatuses.position)),
  add: async (tx, projectId, name, position) => (await tx.insert(projectStatuses).values({ projectId, kind: 'custom', name, position }).returning())[0]!,
  rename: async (tx, id, name) => { await tx.update(projectStatuses).set({ name }).where(eq(projectStatuses.id, id)); },
  drop: async (tx, id) => { await tx.delete(projectStatuses).where(eq(projectStatuses.id, id)); },
  used: (tx, id) => tx.select({ id: tasks.id, deletedAt: tasks.deletedAt }).from(tasks).where(eq(tasks.statusId, id)),
  move: async (tx, projectId, id, target, now) => {
    // 자리를 정하지 않고 옮긴 업무는 칸 맨 위에 놓인다. 옮기는 업무끼리는 보이던 순서를 지킨다.
    const [edge] = await tx.select({ top: min(tasks.boardOrder) }).from(tasks)
      .where(and(eq(tasks.projectId, projectId), eq(tasks.statusId, target.id), isNull(tasks.deletedAt)));
    await tx.execute(sql`
      update tasks set board_order = ${edge?.top ?? ORDER_GAP} - placed.n * ${ORDER_GAP}
      from (select id, row_number() over (order by board_order desc, created_at asc, id asc) as n from tasks where status_id = ${id}) as placed
      where tasks.id = placed.id`);
    await tx.update(tasks).set({ statusId: target.id, ...statusDates('custom', target.kind, now), updatedAt: now }).where(eq(tasks.statusId, id));
  },
  arrange: (tx, rows) => arrangeStatuses(tx, rows),
};

type Type = typeof projectTypes.$inferSelect;

const TYPE: Options<Type> = {
  name: 'type',
  text: { same: '같은 이름의 유형이 있습니다.', full: '유형은 20개까지 추가할 수 있습니다.', basic: '기본 유형은 바꾸거나 제거할 수 없습니다.', move: '옮길 유형을 고르세요.' },
  rows: (tx, projectId) => tx.select().from(projectTypes).where(eq(projectTypes.projectId, projectId)).orderBy(asc(projectTypes.position)),
  add: async (tx, projectId, name, position) => (await tx.insert(projectTypes).values({ projectId, kind: 'custom', name, position }).returning())[0]!,
  rename: async (tx, id, name) => { await tx.update(projectTypes).set({ name }).where(eq(projectTypes.id, id)); },
  drop: async (tx, id) => { await tx.delete(projectTypes).where(eq(projectTypes.id, id)); },
  used: (tx, id) => tx.select({ id: tasks.id, deletedAt: tasks.deletedAt }).from(tasks).where(eq(tasks.typeId, id)),
  move: async (tx, _projectId, id, target, now) => { await tx.update(tasks).set({ typeId: target.id, updatedAt: now }).where(eq(tasks.typeId, id)); },
  // 유형은 추가한 순서대로 두므로 다시 매길 것이 없다.
  arrange: async () => {},
};

const toOption = (row: Option): ProjectOption => ({ id: row.id, name: row.name, kind: row.kind });

/** 프로젝트 관리자가 상태와 유형을 추가하고, 이름을 바꾸고, 제거한다. 기본 상태와 유형은 그대로 둔다. */
@Controller('projects/:projectId')
export class OptionsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(SlackService) private readonly slack: SlackService) {}

  @Post('statuses')
  addStatus(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(optionBody)) body: OptionBody) {
    return this.add(STATUS, user, projectId, body.name);
  }

  @Post('types')
  addType(@User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(optionBody)) body: OptionBody) {
    return this.add(TYPE, user, projectId, body.name);
  }

  @Patch('statuses/:id')
  renameStatus(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(optionBody)) body: OptionBody,
  ) {
    return this.rename(STATUS, user, projectId, id, body.name);
  }

  @Patch('types/:id')
  renameType(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(optionBody)) body: OptionBody,
  ) {
    return this.rename(TYPE, user, projectId, id, body.name);
  }

  /** 할 일과 완료 사이에 놓이는 상태(진행 중과 추가한 상태)의 순서. 할 일은 맨 앞, 완료는 맨 뒤에 고정이다. */
  @Put('statuses/order')
  @HttpCode(204)
  async reorder(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Body(new ZodPipe(reorderBody)) body: { ids: string[] },
  ): Promise<void> {
    await this.change(user, projectId, async (tx) => {
      const rows = await STATUS.rows(tx, projectId);
      const middle = rows.filter(isMiddle);
      const next = body.ids.flatMap((id) => middle.find((row) => row.id === id) ?? []);
      if (body.ids.length !== middle.length || next.length !== middle.length || new Set(body.ids).size !== middle.length) {
        throw invalid({ ids: '상태 목록이 바뀌었습니다. 화면을 새로 고친 뒤 다시 해 보세요.' });
      }
      // 순서가 그대로면 이력을 남기지 않는다.
      if (middle.every((row, at) => row.id === body.ids[at])) return;
      await arrangeStatuses(tx, rows, next);
      const list = (items: Status[]) => items.map((row) => row.name).join(', ');
      await record(tx, { action: 'status.reordered', actorId: user.id, projectId, changes: [{ field: 'order', from: list(middle), to: list(next) }] });
    });
  }

  @Delete('statuses/:id')
  @HttpCode(204)
  removeStatus(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(removeOptionQuery)) query: { moveTo?: string },
  ) {
    return this.remove(STATUS, user, projectId, id, query.moveTo);
  }

  @Delete('types/:id')
  @HttpCode(204)
  removeType(
    @User() user: CurrentUser, @Param('projectId', IdPipe) projectId: string, @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(removeOptionQuery)) query: { moveTo?: string },
  ) {
    return this.remove(TYPE, user, projectId, id, query.moveTo);
  }

  /** 프로젝트를 잡아 상태와 유형을 한 번에 한 사람만 바꾸게 하고, 그동안 업무를 쓰는 요청은 기다리게 한다. */
  private change<T>(user: CurrentUser, projectId: string, run: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await lockProject(tx, projectId, 'change');
      await projectAccess(tx, user, projectId, 'manage');
      return run(tx);
    });
  }

  private add<Row extends Option>(options: Options<Row>, user: CurrentUser, projectId: string, name: string): Promise<ProjectOption> {
    return this.change(user, projectId, async (tx) => {
      const rows = await options.rows(tx, projectId);
      if (rows.filter((row) => row.kind === 'custom').length >= MAX_CUSTOM) throw invalid({ name: options.text.full });
      if (rows.some((row) => row.name === name)) throw invalid({ name: options.text.same });
      const row = await options.add(tx, projectId, name, Math.max(...rows.map((each) => each.position)) + 1);
      await options.arrange(tx, [...rows, row]);
      await record(tx, { action: `${options.name}.created`, actorId: user.id, projectId, changes: [{ field: 'name', from: null, to: name }] });
      return toOption(row);
    });
  }

  private rename<Row extends Option>(options: Options<Row>, user: CurrentUser, projectId: string, id: string, name: string): Promise<ProjectOption> {
    return this.change(user, projectId, async (tx) => {
      const rows = await options.rows(tx, projectId);
      const row = rows.find((item) => item.id === id);
      if (!row) throw notFound();
      if (row.kind !== 'custom') throw invalid({ name: options.text.basic });
      if (rows.some((item) => item.name === name && item.id !== id)) throw invalid({ name: options.text.same });
      if (row.name !== name) {
        await options.rename(tx, id, name);
        await record(tx, { action: `${options.name}.renamed`, actorId: user.id, projectId, changes: [{ field: 'name', from: row.name, to: name }] });
      }
      return toOption({ ...row, name });
    });
  }

  /** 업무가 남아 있으면 moveTo로 옮긴 뒤 제거한다. 옮긴 업무마다 이력을 남긴다. */
  private async remove<Row extends Option>(options: Options<Row>, user: CurrentUser, projectId: string, id: string, moveTo?: string): Promise<void> {
    // 제거하면서 한꺼번에 완료가 된 업무 수. 업무마다 보내면 채널이 넘치므로 한 번만 알린다.
    let done = 0;
    await this.change(user, projectId, async (tx) => {
      const rows = await options.rows(tx, projectId);
      const row = rows.find((item) => item.id === id);
      if (!row) throw notFound();
      if (row.kind !== 'custom') throw invalid({ id: options.text.basic });
      const used = await options.used(tx, id);
      const changes: Change[] = [{ field: 'name', from: row.name, to: null }];
      if (used.length) {
        const target = rows.find((item) => item.id === moveTo && item.id !== id);
        if (!target) {
          const trashed = used.filter((task) => task.deletedAt).length;
          throw invalid({ moveTo: `업무가 ${used.length}개 남아 있습니다${trashed ? `(휴지통 ${trashed}개 포함)` : ''}. ${options.text.move}` });
        }
        await options.move(tx, projectId, id, target, new Date());
        await recordMany(tx, used.map((task) => ({
          action: 'task.updated', actorId: user.id, projectId, taskId: task.id, changes: [{ field: options.name, from: row.name, to: target.name }],
        })));
        if (target.kind === 'done') done = used.filter((task) => !task.deletedAt).length;
        changes.push({ field: 'moved', from: `${used.length}개`, to: target.name });
      }
      await options.drop(tx, id);
      await options.arrange(tx, rows.filter((item) => item.id !== id));
      await record(tx, { action: `${options.name}.deleted`, actorId: user.id, projectId, changes });
    });
    if (done) {
      this.slack.notify(projectId, (project) => `${plain(user.name)} 님이 상태를 제거하면서 업무 ${done}개를 완료로 옮겼습니다 · ${project}`);
    }
  }
}
