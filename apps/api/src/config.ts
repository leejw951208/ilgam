export interface Config {
  databaseUrl: string;
  appUrl: URL;
  adminId: string | undefined;
  adminPassword: string | undefined;
  port: number;
}

export const CONFIG = Symbol('CONFIG');

const devDefaults: Record<string, string> = {
  DATABASE_URL: 'postgres://ilgam:ilgam@localhost:5433/ilgam_dev',
  APP_URL: 'http://localhost:3000',
  ADMIN_ID: 'admin',
  ADMIN_PASSWORD: 'admin-password',
};

export function loadConfig(env = process.env): Config {
  const get = (key: string) => env[key] || (env.NODE_ENV === 'production' ? undefined : devDefaults[key]);
  const need = (key: string) => {
    const value = get(key);
    if (!value) throw new Error(`환경 변수 ${key}를 설정하세요.`);
    return value;
  };
  return {
    databaseUrl: need('DATABASE_URL'),
    appUrl: new URL(need('APP_URL')),
    adminId: get('ADMIN_ID'),
    adminPassword: get('ADMIN_PASSWORD'),
    port: Number(env.PORT ?? 4000),
  };
}
