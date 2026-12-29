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

export const badCursor = () => invalid({ cursor: '목록 위치가 올바르지 않습니다.' });
