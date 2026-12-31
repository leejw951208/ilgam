import { z } from 'zod';
import { invalid } from './errors.js';

export const PAGE_SIZE = 50;

export const encodeCursor = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function decodeCursor(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString());
  } catch {
    throw badCursor();
  }
}

// PostgreSQL에는 0년이 없다. 손으로 만든 목록 위치의 0000년이 DB 오류가 되지 않게 여기서 거른다.
export const notYearZero = (value: string) => !value.startsWith('0000');
/** 목록 위치에 넣는 시각 */
export const cursorTime = z.iso.datetime().refine(notYearZero);

export const badCursor = () => invalid({ cursor: '목록 위치가 올바르지 않습니다.' });
