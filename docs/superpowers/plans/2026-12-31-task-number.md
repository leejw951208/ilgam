# 업무 번호 구현 계획

**목표:** 프로젝트 키와 프로젝트 안 일련번호로 `WEB-12` 모양의 업무 번호를 붙이고 화면·검색·알림·MCP에 보인다.

**설계:** [2026-12-31-task-number-design.md](../specs/2026-12-31-task-number-design.md)

**방식:** 프로젝트에 키와 다음 번호를 두고, 업무를 등록하는 트랜잭션에서 다음 번호를 올리며 가져온다. 응답 형식은 `packages/contract`에서 바꾸고 API·화면·MCP가 따라간다.

## 지킬 것

- 키는 영문 대문자로 시작하는 대문자·숫자 2~10자다. 겹치면 400, `key` 칸에 "이미 쓰는 키입니다."
- 번호는 다시 쓰지 않는다. 동시에 등록해도 겹치지 않는다.
- 이미 병합된 마이그레이션은 고치지 않는다. 생성된 SQL은 손으로 고치지 않고, 기존 값 채우기는 따로 만든 마이그레이션에 쓴다.
- `plugins/ilgam/server.mjs`는 `apps/mcp`를 빌드해 만든다.

## 눈여겨볼 것

- 같은 프로젝트에 동시에 등록할 때 번호가 겹치거나 서로 기다리다 멈추지 않는가
- 완전히 지운 업무의 번호가 다시 나오지 않는가
- 보관한 프로젝트의 키와 겹치는 키를 막는가
- 볼 수 없는 프로젝트의 업무가 번호로 찾아지지 않는가
- 번호 모양이지만 숫자가 너무 큰 말(`AB-99999999999`)을 찾아도 500이 나지 않는가

## 작업

### 1. DB와 응답 형식

- [x] `apps/api/src/db/schema.ts`: `projects.key`, `projects.nextTaskNumber`, `tasks.number`. 마이그레이션 셋(열 추가 → 기존 값 채우기 → 필수·유니크·check)
- [x] `packages/contract/src/index.ts`: `projectKey` 스키마, `createProjectBody.key`(필수), `updateProjectBody.key`, `Task.key`, `Task.project.key`, `ProjectSummary.key`, `ArchivedProject.key`, `TASK_KEY` 정규식

### 2. API

- [x] `insert-project.ts`·`projects.controller.ts`: 키를 받아 만들고, 관리자만 바꾸고, 겹치면 400. 이력에 `key`를 남긴다. 설치할 때의 기본 프로젝트는 `P1`
- [x] `tasks.controller.ts`: 등록할 때 번호를 매긴다. `GET /tasks/:id`가 번호도 받는다
- [x] `task-query.ts`: 응답에 `key`, 번호로 찾기
- [x] Slack 링크와 푸시 알림 제목 앞에 번호
- [x] 테스트: 번호 매기기, 지운 번호를 다시 쓰지 않음, 동시 등록, 키 규칙·중복·권한, 키 변경, 번호로 상세·검색, 볼 수 없는 업무, 큰 숫자

### 3. 화면

- [x] 프로젝트 만들기 두 곳과 프로젝트 설정에 키 칸
- [x] 현황판 카드, 업무 상세, 목록, 휴지통, 프로젝트 목록에 번호·키
- [x] 이력의 `key` 이름
- [x] agent-browser로 모바일 폭과 PC 폭 확인

### 4. MCP 플러그인과 문서

- [x] `apps/mcp/src/index.ts`: 답에 `key`, `taskId`가 번호도 받음. 빌드, 플러그인 버전 올리기
- [x] PRD 7.2에 업무 번호 항목
- [x] `pnpm test`·`pnpm typecheck`·`pnpm build`, `pnpm dev`로 API 직접 호출
