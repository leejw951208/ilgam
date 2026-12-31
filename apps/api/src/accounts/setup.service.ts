import { loginIdSchema, passwordSchema } from '@ilgam/contract';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import argon2 from 'argon2';
import { CONFIG, type Config } from '../config.js';
import { DB, type Db } from '../db/db.js';
import { users } from '../db/schema.js';
import { insertProject } from '../projects/insert-project.js';

/** 사용자가 한 명도 없으면 관리자와 기본 프로젝트를 만든다. */
@Injectable()
export class SetupService implements OnApplicationBootstrap {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const [existing] = await this.db.select({ id: users.id }).from(users).limit(1);
    if (existing) return;
    const loginId = loginIdSchema.safeParse(this.config.adminId);
    if (!loginId.success) throw new Error(`ADMIN_ID: ${loginId.error.issues[0]!.message}`);
    const password = passwordSchema.safeParse(this.config.adminPassword);
    if (!password.success) throw new Error(`ADMIN_PASSWORD: ${password.error.issues[0]!.message}`);
    const passwordHash = await argon2.hash(password.data);
    await this.db.transaction(async (tx) => {
      const [admin] = await tx
        .insert(users)
        .values({ loginId: loginId.data, name: loginId.data, passwordHash, isAdmin: true, mustChangePassword: true })
        .returning();
      await insertProject(tx, { name: '기본 프로젝트', key: 'P1' }, admin!);
    });
    new Logger('Setup').log(`관리자 계정 ${loginId.data}을(를) 만들었습니다.`);
  }
}
