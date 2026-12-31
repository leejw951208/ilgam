import { type Comment, commentBody, type CommentBody, cursorQuery, type Page, type Role } from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { TokenAllowed, User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { badCursor, cursorTime, decodeCursor, encodeCursor, PAGE_SIZE } from '../common/cursor.js';
import { forbidden, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, type Tx } from '../db/db.js';
import { comments, tasks, users } from '../db/schema.js';
import { canEdit, canManage, projectAccess } from '../projects/access.js';
import { PushService } from '../push/push.service.js';

const cursorOf = z.tuple([cursorTime, z.uuid()]);

type Row = typeof comments.$inferSelect;

/** 쓴 사람은 프로젝트에 속해 있는 동안 고치고 지운다. 프로젝트 관리자는 남의 댓글도 지울 수 있다. */
const toComment = (user: CurrentUser, role: Role | null, row: Row, authorName: string): Comment => {
  const mine = row.authorId === user.id && canEdit(user, role);
  return {
    id: row.id,
    body: row.body,
    author: { id: row.authorId, name: authorName },
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    canEdit: mine,
    canDelete: mine || canManage(user, role),
  };
};

@Controller()
export class CommentsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(PushService) private readonly push: PushService) {}

  /** 최근에 쓴 것부터 준다. 휴지통에 있는 업무의 댓글은 볼 수 없다. */
  @TokenAllowed()
  @Get('tasks/:id/comments')
  async list(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Query(new ZodPipe(cursorQuery)) query: { cursor?: string },
  ): Promise<Page<Comment>> {
    const [task] = await this.db.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
    if (!task) throw notFound();
    const { role } = await projectAccess(this.db, user, task.projectId);
    let after;
    if (query.cursor) {
      const cursor = cursorOf.safeParse(decodeCursor(query.cursor));
      if (!cursor.success) throw badCursor();
      after = sql`(${comments.createdAt}, ${comments.id}) < (${cursor.data[0]}::timestamptz, ${cursor.data[1]}::uuid)`;
    }
    const rows = await this.db
      .select({ comment: comments, authorName: users.name })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(and(eq(comments.taskId, id), after))
      .orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1)?.comment;
    return {
      items: page.map((row) => toComment(user, role, row.comment, row.authorName)),
      nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor([last.createdAt, last.id]) : null,
    };
  }

  @TokenAllowed()
  @Post('tasks/:id/comments')
  async create(@User() user: CurrentUser, @Param('id', IdPipe) id: string, @Body(new ZodPipe(commentBody)) body: CommentBody): Promise<Comment> {
    const { comment, task } = await this.db.transaction(async (tx) => {
      // 쓰는 사이에 업무가 휴지통으로 가거나 완전히 지워지지 않게 업무를 잡는다.
      const [task] = await tx
        .select({ projectId: tasks.projectId, number: tasks.number, title: tasks.title, assigneeId: tasks.assigneeId }).from(tasks)
        .where(and(eq(tasks.id, id), isNull(tasks.deletedAt))).for('key share');
      if (!task) throw notFound();
      const { role, project } = await projectAccess(tx, user, task.projectId, 'edit');
      const [row] = await tx.insert(comments).values({ taskId: id, authorId: user.id, body: body.body }).returning();
      return { comment: toComment(user, role, row!, user.name), task: { ...task, key: `${project.key}-${task.number}` } };
    });
    // 업무를 맡은 사람의 기기에 알린다. 자기 업무에 자기가 쓴 댓글은 알리지 않는다.
    if (task.assigneeId && task.assigneeId !== user.id) {
      this.push.notify(task.assigneeId, task.projectId, { title: `${user.name} 님이 댓글을 달았습니다`, body: `${task.key} ${task.title}: ${comment.body}`, url: `/tasks/${id}` });
    }
    return comment;
  }

  @Patch('comments/:id')
  async update(@User() user: CurrentUser, @Param('id', IdPipe) id: string, @Body(new ZodPipe(commentBody)) body: CommentBody): Promise<Comment> {
    return this.db.transaction(async (tx) => {
      const { row, role } = await this.find(tx, user, id);
      if (row.authorId !== user.id) throw forbidden('자기가 쓴 댓글만 고칠 수 있습니다.');
      if (!canEdit(user, role)) throw forbidden();
      if (body.body === row.body) return toComment(user, role, row, user.name);
      const [saved] = await tx.update(comments).set({ body: body.body, editedAt: new Date() }).where(eq(comments.id, id)).returning();
      return toComment(user, role, saved!, user.name);
    });
  }

  @Delete('comments/:id')
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { row, role } = await this.find(tx, user, id);
      const mine = row.authorId === user.id && canEdit(user, role);
      if (!mine && !canManage(user, role)) throw forbidden('자기가 쓴 댓글만 지울 수 있습니다.');
      await tx.delete(comments).where(eq(comments.id, id));
    });
  }

  /** 고치거나 지울 댓글을 잡는다. 볼 수 없는 프로젝트나 휴지통에 있는 업무의 댓글은 없는 것으로 본다. */
  private async find(tx: Tx, user: CurrentUser, id: string): Promise<{ row: Row; role: Role | null }> {
    const [row] = await tx.select().from(comments).where(eq(comments.id, id)).for('update');
    if (!row) throw notFound();
    const [task] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, row.taskId), isNull(tasks.deletedAt)));
    if (!task) throw notFound();
    const { role } = await projectAccess(tx, user, task.projectId);
    return { row, role };
  }
}
