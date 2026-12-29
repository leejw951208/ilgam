import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { record } from '../common/activity.js';
import type { Db } from '../db/db.js';
import { users } from '../db/schema.js';
import { endSessions } from './sessions.js';

export async function resetAdminPassword(db: Db): Promise<{ loginId: string; password: string }> {
  const [admin] = await db.select().from(users).where(eq(users.isAdmin, true));
  if (!admin) throw new Error('관리자 계정이 없습니다. 서버를 먼저 시작하세요.');
  const password = randomBytes(12).toString('base64url');
  const passwordHash = await argon2.hash(password);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, mustChangePassword: true }).where(eq(users.id, admin.id));
    await endSessions(tx, admin.id);
    await record(tx, { action: 'password.reset', actorId: null, changes: [{ field: 'user', from: null, to: admin.name }] });
  });
  return { loginId: admin.loginId, password };
}
