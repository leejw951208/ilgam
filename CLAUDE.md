# CLAUDE.md

## 프로젝트 한 줄 설명
- 자기 서버에 직접 설치해 쓰는 한국어 업무 기록·관리 PWA. 기능 범위는 `docs/PRD-ilgam.md`

## 도메인 용어
- **업무** — 할 일 1건. 프로젝트 하나에 반드시 속한다
- **묶음** — 프로젝트 안에서 관련 업무를 모은 것(Jira의 에픽)
- **상태** — 기본은 할 일·진행 중·완료. 완료는 늘 맨 마지막
- **역할** — 관리자 / 프로젝트 관리자 / 멤버

## 작업 방식
- 티켓 없이 작업한다. 브랜치 이름은 `{타입}/{짧은-영문-설명}`으로 한다. (예: `feature/backup-docs`)
- 커밋 요청을 받으면 커밋 → 푸시 → `main` PR 생성 → 병합까지 이어서 한다.
- 테스트: `pnpm db:up`으로 DB를 띄우고 `pnpm test`·`pnpm typecheck`·`pnpm build`를 돌린 뒤, `pnpm dev`(화면 3000, API 4000)로 띄워 바꾼 API와 화면을 확인한다.
- 화면은 `agent-browser` CLI로 확인한다. 처음 쓸 때 `agent-browser skills get core`로 사용법을 확인한다.
- 서버는 개발 DB `ilgam_dev`에 연결한다. `ilgam`은 실사용 DB라 테스트에 쓰지 않는다.
