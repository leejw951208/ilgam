import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const root = fileURLToPath(new URL('../..', import.meta.url));
// rewrites는 빌드할 때 정해진다. Docker 이미지는 API_URL=http://api:4000으로 빌드한다.
const api = process.env.API_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  turbopack: { root },
  poweredByHeader: false,
  // next dev가 AGENTS.md를 만들지 않게 한다.
  agentRules: false,
  experimental: { agentUpgrade: false },
  rewrites: async () => [{ source: '/api/:path*', destination: `${api}/api/:path*` }],
};

export default config;
