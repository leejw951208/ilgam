import { type Holiday, holidayBody, type HolidayBody, type Page } from '@ilgam/contract';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { User } from '../accounts/auth.guard.js';
import type { CurrentUser } from '../accounts/sessions.js';
import { record } from '../common/activity.js';
import { forbidden, invalid, notFound } from '../common/errors.js';
import { IdPipe, ZodPipe } from '../common/pipes.js';
import { DB, type Db, isUniqueViolation } from '../db/db.js';
import { holidays } from '../db/schema.js';

const toHoliday = ({ id, date, name }: typeof holidays.$inferSelect): Holiday => ({ id, date, name });
const label = ({ date, name }: Holiday) => `${date} ${name}`;

/** 임시공휴일. 모두가 달력에서 보고, 관리자만 추가하고 지운다. */
@Controller('holidays')
export class HolidaysController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(): Promise<Page<Holiday>> {
    const rows = await this.db.select().from(holidays).orderBy(asc(holidays.date));
    return { items: rows.map(toHoliday), nextCursor: null };
  }

  @Post()
  async create(@User() user: CurrentUser, @Body(new ZodPipe(holidayBody)) body: HolidayBody): Promise<Holiday> {
    if (!user.isAdmin) throw forbidden();
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(holidays).values({ ...body, createdBy: user.id }).returning();
        const holiday = toHoliday(row!);
        await record(tx, { action: 'holiday.created', actorId: user.id, changes: [{ field: 'holiday', from: null, to: label(holiday) }] });
        return holiday;
      });
    } catch (error) {
      throw isUniqueViolation(error) ? invalid({ date: '이미 추가한 날짜입니다.' }) : error;
    }
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@User() user: CurrentUser, @Param('id', IdPipe) id: string): Promise<void> {
    if (!user.isAdmin) throw forbidden();
    await this.db.transaction(async (tx) => {
      const [row] = await tx.delete(holidays).where(eq(holidays.id, id)).returning();
      if (!row) throw notFound();
      await record(tx, { action: 'holiday.deleted', actorId: user.id, changes: [{ field: 'holiday', from: label(toHoliday(row)), to: null }] });
    });
  }
}
