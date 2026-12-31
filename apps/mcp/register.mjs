#!/usr/bin/env node
// Claude Code에 일감 MCP 서버를 등록한다. 저장소 경로를 알아서 넣고, 이미 등록돼 있으면 바꿔 넣는다.
// 쓰는 법: pnpm mcp:add [일감 주소]   (토큰은 물어본다. 명령에 적지 않아 셸 기록에 남지 않는다)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const print = args.includes('--print');
const url = (args.find((arg) => !arg.startsWith('--')) ?? 'http://localhost:3000').replace(/\/+$/, '');
const entry = fileURLToPath(new URL('./dist/index.js', import.meta.url));

if (!/^https?:\/\//.test(url)) fail(`일감 주소는 http:// 나 https:// 로 시작해야 합니다: ${url}`);
if (!existsSync(entry)) fail('MCP 서버가 아직 빌드되지 않았습니다. 저장소에서 pnpm mcp:add 로 실행하세요.');

const token = process.env.ILGAM_TOKEN || (await ask('일감의 설정 > 개인 토큰에서 만든 값을 붙여 넣으세요: '));
if (!/^ilgam_[A-Za-z0-9_-]{20,100}$/.test(token)) fail('토큰 모양이 아닙니다. ilgam_ 으로 시작하는 값을 그대로 붙여 넣으세요.');

// 어느 폴더에서 Claude Code를 열어도 쓸 수 있게 사용자 범위로 등록한다.
const add = ['mcp', 'add', '-s', 'user', 'ilgam', '-e', `ILGAM_URL=${url}`, '-e', `ILGAM_TOKEN=${token}`, '--', 'node', entry];
if (print) {
  console.log(['claude', ...add].join(' ').replace(token, 'ilgam_…'));
  process.exit(0);
}
// 토큰을 바꿔 넣을 때를 위해 전에 등록한 것을 먼저 지운다. 없으면 실패하지만 그대로 둔다.
spawnSync('claude', ['mcp', 'remove', '-s', 'user', 'ilgam'], { stdio: 'ignore' });
const done = spawnSync('claude', add, { stdio: 'inherit' });
if (done.error) fail('claude 명령을 찾지 못했습니다. Claude Code가 설치돼 있는지 확인하세요.');
if (done.status !== 0) process.exit(done.status ?? 1);
console.log(`\n${url} 의 일감을 Claude Code에 등록했습니다. Claude Code를 다시 열면 쓸 수 있습니다.`);

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** 붙여 넣은 값이 화면에 보이지 않게 받는다. */
function ask(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
    // 물음 뒤에 치는 글자는 찍지 않는다.
    rl._writeToOutput = (text) => { if (text.includes(question)) process.stdout.write(question); };
  });
}
