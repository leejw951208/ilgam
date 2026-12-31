import { FILE_MAX_BYTES, fileQuery, FILES_PER_TASK, type Page, type Role, type TaskFile } from '@ilgam/contract';
import { Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { record } from '../common/activity.js';
import { ApiError, forbidden, invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db } from '../db/db.js';
import { taskFiles, tasks, users } from '../db/schema.js';
import { canEdit, canManage, projectAccess } from '../projects/access.js';

const MEGA = FILE_MAX_BYTES / 1024 / 1024;
const tooLarge = () => new ApiError(413, 'VALIDATION_FAILED', `파일 하나는 ${MEGA}MB까지 올릴 수 있습니다.`, { file: `파일 하나는 ${MEGA}MB까지 올릴 수 있습니다.` });

/**
 * 요청 본문을 한도까지만 읽는다. 넘으면 그 자리에서 거절하고, 뒤이어 오는 내용은 모으지 않고 흘려보낸다.
 * 연결을 끊지 않아야 보내는 쪽이 413 응답을 받는다.
 */
function readBody(req: Request): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > FILE_MAX_BYTES) {
      req.resume();
      return reject(tooLarge());
    }
    let chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size <= FILE_MAX_BYTES) return void chunks.push(chunk);
      // 길이를 알리지 않고 보낸 요청은 받아 봐야 넘은 것을 안다.
      over = true;
      chunks = [];
      reject(tooLarge());
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    // 올리다가 끊겼다. 응답을 받을 쪽이 없지만 기다리는 일은 끝낸다.
    req.on('close', () => { if (!req.complete) reject(invalid({ file: '파일을 올리다가 연결이 끊겼습니다.' })); });
    req.on('error', () => reject(invalid({ file: '파일을 올리다가 연결이 끊겼습니다.' })));
  });
}

type Row = Pick<typeof taskFiles.$inferSelect, 'id' | 'name' | 'size' | 'uploaderId' | 'createdAt'>;
const columns = { id: taskFiles.id, name: taskFiles.name, size: taskFiles.size, uploaderId: taskFiles.uploaderId, createdAt: taskFiles.createdAt };

/** 올린 사람은 프로젝트에 속해 있는 동안 지운다. 프로젝트 관리자는 남이 올린 파일도 지울 수 있다. */
const toFile = (user: CurrentUser, role: Role | null, row: Row, uploaderName: string): TaskFile => ({
  id: row.id,
  name: row.name,
  size: row.size,
  uploader: { id: row.uploaderId, name: uploaderName },
  createdAt: row.createdAt.toISOString(),
  canDelete: (row.uploaderId === user.id && canEdit(user, role)) || canManage(user, role),
});

@Controller()
export class FilesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** 올린 순으로 준다. 업무 하나에 붙일 수 있는 수가 정해져 있어 나눠 주지 않는다. 휴지통에 있는 업무의 파일은 볼 수 없다. */
  @Get('tasks/:id/files')
  async list(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<Page<TaskFile>> {
    const role = await this.roleIn(user, id);
    const rows = await this.db
      .select({ file: columns, uploaderName: users.name })
      .from(taskFiles).innerJoin(users, eq(users.id, taskFiles.uploaderId))
      .where(eq(taskFiles.taskId, id)).orderBy(asc(taskFiles.createdAt), asc(taskFiles.id));
    return { items: rows.map((row) => toFile(user, role, row.file, row.uploaderName)), nextCursor: null };
  }

  /** 파일 내용을 요청 본문에 그대로 실어 올린다. 이름은 주소의 name에 적는다. */
  @Post('tasks/:id/files')
  async upload(
    @User() user: CurrentUser, @Param('id', IdPipe) id: string, @Query(new ZodPipe(fileQuery)) query: { name: string }, @Req() req: Request,
  ): Promise<TaskFile> {
    // JSON으로 보내면 본문을 서버가 먼저 읽어 버려 파일 내용을 받을 수 없다.
    if (!req.is('application/octet-stream')) throw invalid({ file: '파일을 올리는 형식이 아닙니다.' });
    // 올릴 수 없는 요청의 본문을 다 받지 않도록 먼저 확인한다. 저장할 때 한 번 더 확인한다.
    await this.roleIn(user, id, 'edit');
    const content = await readBody(req);
    if (!content.length) throw invalid({ file: '빈 파일은 올릴 수 없습니다.' });
    return this.db.transaction(async (tx) => {
      // 같은 업무에 올리는 요청을 한 번에 하나씩 처리해 수 한도를 지킨다. 올리는 사이에 업무가 지워지지도 않는다.
      const [task] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt))).for('no key update');
      if (!task) throw notFound();
      const { role } = await projectAccess(tx, user, task.projectId, 'edit');
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(taskFiles).where(eq(taskFiles.taskId, id));
      if (n >= FILES_PER_TASK) throw invalid({ file: `업무 하나에 파일은 ${FILES_PER_TASK}개까지 붙일 수 있습니다.` });
      const [row] = await tx.insert(taskFiles).values({ taskId: id, uploaderId: user.id, name: query.name, size: content.length, content }).returning(columns);
      await record(tx, { action: 'file.added', actorId: user.id, projectId: task.projectId, taskId: id, changes: [{ field: 'file', from: null, to: query.name }] });
      return toFile(user, role, row!, user.name);
    });
  }

  /** 늘 내려받게 한다. 올린 파일을 이 사이트의 화면으로 열면 그 안의 스크립트가 로그인한 사람의 권한으로 돈다. */
  @Get('files/:id')
  async download(@User() user: CurrentUser, @Param('id', IdPipe) id: string, @Res() res: Response): Promise<void> {
    const [found] = await this.db.select({ taskId: taskFiles.taskId }).from(taskFiles).where(eq(taskFiles.id, id));
    if (!found) throw notFound();
    await this.roleIn(user, found.taskId);
    const [file] = await this.db.select({ name: taskFiles.name, content: taskFiles.content }).from(taskFiles).where(eq(taskFiles.id, id));
    if (!file) throw notFound();
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.content.length),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.end(file.content);
  }

  @Delete('files/:id')
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [file] = await tx.select({ ...columns, taskId: taskFiles.taskId }).from(taskFiles).where(eq(taskFiles.id, id)).for('update');
      if (!file) throw notFound();
      const [task] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, file.taskId), isNull(tasks.deletedAt)));
      if (!task) throw notFound();
      const { role } = await projectAccess(tx, user, task.projectId);
      const mine = file.uploaderId === user.id && canEdit(user, role);
      if (!mine && !canManage(user, role)) throw forbidden('자기가 올린 파일만 지울 수 있습니다.');
      await tx.delete(taskFiles).where(eq(taskFiles.id, id));
      await record(tx, { action: 'file.removed', actorId: user.id, projectId: task.projectId, taskId: file.taskId, changes: [{ field: 'file', from: file.name, to: null }] });
    });
  }

  /** 휴지통에 없는 업무에서의 내 역할. 볼 수 없는 프로젝트의 업무는 없는 것으로 본다(404). */
  private async roleIn(user: CurrentUser, taskId: string, need: 'view' | 'edit' = 'view'): Promise<Role | null> {
    const [task] = await this.db.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)));
    if (!task) throw notFound();
    return (await projectAccess(this.db, user, task.projectId, need)).role;
  }
}
