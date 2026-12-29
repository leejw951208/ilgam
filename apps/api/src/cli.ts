import { resetAdminPassword } from './accounts/reset-admin.js';
import { loadConfig } from './config.js';
import { openDb } from './db/db.js';

if (process.argv[2] !== 'reset-admin-password') {
  console.error('사용법: node dist/cli.js reset-admin-password');
  process.exit(1);
}

const db = await openDb(loadConfig().databaseUrl);
try {
  const { loginId, password } = await resetAdminPassword(db);
  console.log(`아이디: ${loginId}\n임시 비밀번호: ${password}\n로그인하면 새 비밀번호를 정합니다.`);
} finally {
  await db.$client.end();
}
