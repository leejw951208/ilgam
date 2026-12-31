# CLAUDE.md

## 프로젝트 한 줄 설명
- 자기 서버에 직접 설치해 쓰는 한국어 업무 기록·관리 PWA. 기능 범위는 `docs/PRD-ilgam.md`

## 도메인 용어
- **업무** — 할 일 1건. 프로젝트 하나에 반드시 속한다
- **묶음** — 프로젝트 안에서 관련 업무를 모은 것(Jira의 에픽)
- **상태** — 기본은 할 일·진행 중·완료. 완료는 늘 맨 마지막
- **역할** — 관리자 / 프로젝트 관리자 / 멤버

## 사용자 동의 없이 건드리지 말 것
- `node_modules/`, `dist/`, `.next/` — 빌드 산출물
- `.env`, `docker-compose.override.yml`, `*.dump` — 설치한 사람의 설정과 백업
- 마이그레이션·의존성·로그 규칙은 `.claude/rules/`에 있고, 해당 파일을 다룰 때 로드된다

## 주의할 동작
- **DB 세 개** — 컨테이너 하나에 `ilgam`(실사용)·`ilgam_dev`(개발)·`ilgam_test`(테스트)가 있다. `pnpm dev`는 `DATABASE_URL`이 없으면 `ilgam_dev`에 붙는다
- **마이그레이션 자동 적용** — 서버가 뜰 때와 테스트를 시작할 때 연결한 DB에 적용된다
- **Origin 확인** — 값을 바꾸는 요청은 `Origin`이 `APP_URL`과 같아야 한다. 직접 호출할 때 `Origin: http://localhost:3000`을 붙인다
- **플러그인의 MCP 서버** — `plugins/ilgam/server.mjs`는 `apps/mcp`를 빌드하면 다시 만들어지는 파일이다. 손으로 고치지 않는다. `apps/mcp`를 고쳤으면 빌드해서 이 파일도 함께 커밋하고 `plugins/ilgam/.claude-plugin/plugin.json`의 버전을 올린다
- **요청·응답 형식** — `packages/contract`의 zod 스키마를 화면과 API가 함께 쓴다. 고치면 양쪽에 영향이 간다
