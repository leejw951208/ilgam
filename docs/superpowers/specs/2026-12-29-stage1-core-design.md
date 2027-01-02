# 1단계 설계: 기본 사용

상태: 승인 · 2026-12-29 · 기준 문서: [PRD](../../PRD-ilgam.md)

"(설계안)"은 PRD에 없어 이 문서에서 정한 값이다.

## 1. 목적

설치한 사람이 로그인해 프로젝트를 만들고, 동료를 초대하고, 제목 한 줄로 업무를 등록해 상태를 바꾸고, 누가 무엇을 바꿨는지 볼 수 있게 한다. 이 단계만으로도 실제로 쓸 수 있어야 한다.

- 포함: Docker 구성, 로그인·초대·재설정, 프로젝트·멤버, 업무 등록·수정, 변경 이력, 내 업무 목록
- 2단계: 현황판, 묶음, 상태·유형 설정, 업무 삭제와 휴지통
- 3단계: 공휴일, Slack 알림, PWA·오프라인, 백업 명령, 설치 문서
- 피해야 할 것: 등록할 때 필수 입력이 제목 외에 늘어나는 것, 설치할 때 설정이 늘어나는 것

## 2. 접근 방식

| 방식 | 장단점 | 결정 |
|---|---|---|
| A. 주소 하나. Next.js가 `/api/*`를 NestJS로 전달 | 도메인·인증서 하나, 쿠키가 단순함. 요청이 Next.js를 한 번 거침 | **선택(사용자)** |
| B. 웹과 API 주소 분리 | 완전히 독립됨. 설치자가 주소 두 개와 CORS를 설정해야 함 | 제외 |
| C. Next.js가 중간 서버 | 화면별 가공이 쉬움. 같은 API를 두 번 만듦 | 제외 |

DB 접근은 Drizzle을 쓴다(설계안). 스키마를 TypeScript로 쓰고 마이그레이션이 SQL 파일로 남는다. Prisma 8은 직전 버전과 사용법이 크게 달라 제외했다.

## 3. 구성

```
apps/web            Next.js. 화면만 담당. DB에 접근하지 않음
apps/api            NestJS. 업무 규칙, 권한, 이력, DB
packages/contract   요청 검증 스키마(zod)와 응답 타입. 양쪽이 함께 사용
docker-compose.yml  web, api, db (DB 하나에 실사용·개발·테스트 DB)
```

- 외부에 여는 포트는 web의 3000 하나다. api(4000)와 db는 Compose 내부에서만 접근한다.
- web은 `rewrites`로 `/api/*`를 `http://api:4000/api/*`에 전달한다. 로컬 개발에서는 `http://localhost:4000`이다.
- api는 시작할 때 마이그레이션을 적용하고, 사용자가 한 명도 없으면 관리자와 "기본 프로젝트"라는 이름의 프로젝트 하나를 만든다(설계안). 설치하자마자 업무를 등록할 수 있게 하기 위해서다. 관리자 이름은 처음에 `ADMIN_ID`와 같고 설정에서 바꾼다.
- 로컬 개발 DB는 5433 포트를 쓴다. 5432는 이 PC에서 이미 사용 중이다.

설치: `.env`에 아래 값을 넣고 `docker compose up -d --build`를 실행한다.

| 값 | 설명 |
|---|---|
| `APP_URL` | 접속 주소. 초대 링크 생성과 요청 출처 확인에 사용. https면 쿠키에 Secure를 붙임 |
| `ADMIN_ID`, `ADMIN_PASSWORD` | 첫 관리자 계정. 첫 로그인에서 비밀번호를 바꿔야 함 |
| `POSTGRES_PASSWORD` | DB 비밀번호 |

관리자 비밀번호 재설정: `docker compose exec api node dist/cli.js reset-admin-password`. 임시 비밀번호를 출력하고 다음 로그인에서 바꾸게 한다. 기존 세션은 모두 끊는다.

## 4. DB 스키마

id는 uuid, 시각은 timestamptz다. 별도 표시가 없으면 NOT NULL이다.

**users**: id, login_id(소문자로 저장, unique), name, password_hash(argon2id), is_admin, must_change_password, last_project_id(null 가능), deactivated_at(null 가능), created_at

**sessions**: id, user_id, token_hash(unique), expires_at, created_at

**account_links**: id, kind(`invite`|`reset`), token_hash(unique), user_id(reset만), project_ids uuid[](invite만), created_by, expires_at, used_at(null 가능), created_at

**projects**: id, name, description, is_public, created_by, created_at

**project_members**: project_id + user_id(PK), role(`manager`|`member`), created_at

**project_statuses**: id, project_id, kind(`todo`|`in_progress`|`done`|`custom`), name, position

**project_types**: id, project_id, kind(`feature`|`bug`|`doc`|`other`|`custom`), name, position

**tasks**: id, project_id, title(1~200자), description(기본 빈 문자열), type_id, status_id, assignee_id(null 가능), due_date(date, null 가능), started_at(null 가능), completed_at(null 가능), created_by, created_at, updated_at
- 인덱스: (project_id, status_id), (assignee_id, due_date)
- type_id와 status_id가 같은 프로젝트의 것인지 복합 외래 키로 보장한다.

**activity_logs**: id(bigint 자동 증가), project_id(null 가능), task_id(null 가능), actor_id(null 가능, 서버 명령일 때), action, changes(jsonb), created_at
- changes: `[{ "field": "status", "from": "할 일", "to": "진행 중" }]`. 바뀔 당시의 표시 이름을 저장해 나중에 이름이 바뀌어도 이력이 그대로 읽히게 한다.
- DB 트리거로 UPDATE와 DELETE를 막는다. 원본이 지워져도 남도록 project_id와 task_id에는 외래 키를 걸지 않는다.

상태와 유형은 1단계에서 고칠 수 없지만 처음부터 표로 둔다. 2단계에서 데이터 이전 없이 설정 기능을 붙이기 위해서다. 묶음과 삭제에 필요한 열은 2단계에서 추가한다.

## 5. 규칙

### 업무
- 등록 필수값은 제목뿐이다. 프로젝트 기본값은 last_project_id이고, 없거나 등록 권한이 없으면 등록할 수 있는 프로젝트 중 가장 먼저 만든 것이다. 유형은 기타, 상태는 할 일이다.
- 담당자 기본값은 등록한 사람이다(설계안). 비어 있으면 방금 적은 업무가 내 업무 목록에 나오지 않기 때문이다. 등록 전에 "없음"이나 다른 사람으로 바꿀 수 있다. 등록한 사람이 관리자면 비워 둔다.
- 담당자는 그 프로젝트의 멤버만 고를 수 있다. 관리자는 사이트를 관리하는 계정이라 멤버가 되지 않으므로 담당자도 될 수 없다(2027-01-02 결정).
- 업무의 프로젝트는 등록한 뒤 바꿀 수 없다(설계안).
- 상태 변경 때 시작일: 할 일이 되면 비우고, 할 일에서 벗어나면 현재 시각을 넣는다. 그 외에는 유지한다.
- 상태 변경 때 완료일: 완료가 되면 현재 시각을 넣고, 완료에서 벗어나면 비운다. 할 일에서 바로 완료로 가면 둘 다 기록한다.
- 업무 변경과 이력 저장은 한 트랜잭션으로 처리한다. 값이 같으면 이력을 남기지 않는다. 설명은 바뀌기 전과 후 전체를 저장한다.
- 동시에 고치면 나중에 저장한 값이 남는다(설계안). 바뀐 항목만 전송하므로 서로 다른 항목은 덮어쓰지 않는다.
- "오늘"은 Asia/Seoul 기준이다(설계안).

### 권한

| 동작 | 관리자 | 프로젝트 관리자 | 멤버 | 속하지 않음(전체 공개) | 속하지 않음(비공개) |
|---|---|---|---|---|---|
| 프로젝트·업무·이력 보기 | O | O | O | O | X |
| 업무 등록·수정 | O | O | O | X | X |
| 프로젝트 이름·설명 수정, 역할이 멤버인 사람 넣고 빼기 | O | O | X | X | X |
| 프로젝트 생성, 공개 범위, 프로젝트 관리자 지정·해제·빼기 | O | X | X | X | X |
| 초대·재설정 링크, 멤버 내보내기, 전체 설정 이력 보기 | O | X | X | X | X |

- 볼 수 없는 것은 404, 볼 수 있지만 할 수 없는 동작은 403으로 응답한다.
- 관리자는 멤버가 아니어도 모든 프로젝트를 관리한다. 프로젝트를 만들어도 멤버로 들어가지 않고, 멤버로 넣으려 하면 403이다(2027-01-02 결정).
- 관리자는 설치할 때 만든 한 명이다. 관리자를 추가하거나 넘기는 기능은 없다(설계안). 관리자는 자신을 내보낼 수 없다.

### 계정
- login_id는 영문 소문자·숫자·`._-` 3~30자, 비밀번호는 10자 이상, 이름은 1~30자다(설계안).
- 초대 링크는 7일, 재설정 링크는 24시간 동안 한 번만 쓸 수 있다(설계안). 토큰은 해시로 저장하고, 링크는 만들 때 한 번만 보여 준다. 관리자는 아직 쓰지 않은 초대를 목록에서 보고 취소할 수 있다(설계안). 취소하면 행을 지우고 이력에 남긴다. 새 재설정 링크를 만들면 이전 링크는 무효가 된다.
- 초대할 때 들어갈 프로젝트를 고를 수 있다(설계안). 가입하자마자 업무를 등록할 수 있게 하기 위해서다. 역할은 멤버다.
- 세션은 30일이고 사용하면 연장된다(설계안). 비밀번호를 바꾸거나 재설정하면 다른 세션을 모두 끊는다.
- 로그인은 아이디별로 15분에 10번 실패하면 15분 동안 막는다(설계안). api 메모리에서 세며, 없는 아이디도 같은 방식으로 응답한다.
- 내보낸 멤버는 로그인할 수 없고 세션과 프로젝트 소속이 지워진다. 계정과 이력은 남고, 같은 login_id는 다시 쓸 수 없다.
- 프로젝트에서 빠지거나 내보내진 사람이 맡던 업무의 담당자는 그대로 둔다(설계안). 화면에 "빠진 멤버"라고 표시해 다시 배정하게 한다.

### 보안
- 쿠키는 HttpOnly, SameSite=Lax다. 값을 바꾸는 요청은 Origin이 `APP_URL`과 같아야 한다.
- 비밀번호를 바꿔야 하는 계정은 내 정보, 비밀번호 변경, 로그아웃 외의 API에서 403 `PASSWORD_CHANGE_REQUIRED`를 받는다.

## 6. API

성공하면 자원을 그대로 돌려준다. 목록은 `{ "items": [], "nextCursor": null }`이고 업무와 이력은 50개씩 나눈다. 나머지 목록은 한 번에 모두 준다. 필드는 camelCase, 시각은 ISO 8601(UTC), 날짜는 `YYYY-MM-DD`다.

오류:
```json
{ "code": "VALIDATION_FAILED", "message": "제목을 입력하세요.", "fields": { "title": "제목을 입력하세요." } }
```
`fields`는 입력 오류(400)에만 있다. 401 로그인 필요, 403 권한 없음, 404 없음, 409 중복, 410 만료되거나 사용한 링크, 429 시도 초과.

| 메서드 | 경로 | 내용 |
|---|---|---|
| POST | /api/auth/login, /api/auth/logout | 로그인, 로그아웃 |
| GET·PATCH | /api/me | 내 정보(이름, 관리자 여부, 비밀번호 변경 필요 여부, 마지막 프로젝트), 이름 수정 |
| PUT | /api/me/password | 현재 비밀번호 확인 후 변경 |
| GET·POST | /api/links/:token | 링크 확인, 가입 또는 재설정 완료 |
| GET | /api/users | 활성 사용자 목록. 관리자와 프로젝트 관리자만 |
| POST | /api/invites | 초대 링크 생성 `{ projectIds }` → `{ url, expiresAt }` |
| GET | /api/invites | 아직 쓰지 않은 초대 목록(만든 때, 만료, 들어갈 프로젝트) |
| DELETE | /api/invites/:id | 초대 취소 |
| POST | /api/users/:id/reset-link | 재설정 링크 생성 |
| DELETE | /api/users/:id | 멤버 내보내기 |
| GET·POST | /api/projects | 볼 수 있는 프로젝트 목록, 생성 |
| GET·PATCH | /api/projects/:id | 상세(상태·유형·멤버·내 권한 포함), 수정 |
| PUT·DELETE | /api/projects/:id/members/:userId | 멤버 추가·역할 변경 `{ role }`, 빼기 |
| GET | /api/projects/:id/activities | 프로젝트 설정 이력 |
| GET | /api/activities | 프로젝트에 속하지 않는 이력(초대, 가입, 내보내기, 재설정). 관리자만 |
| GET | /api/tasks | 업무 목록. `projectId`, `assignee=me`, `done=true|false`, `cursor` |
| POST | /api/tasks | 등록 `{ title, projectId?, typeId?, assigneeId?, dueDate? }` |
| GET·PATCH | /api/tasks/:id | 상세, 바뀐 항목만 수정 |
| GET | /api/tasks/:id/activities | 업무 이력, 최신순 |

업무 응답:
```json
{
  "id": "…", "title": "로그인 오류 확인", "description": "",
  "project": { "id": "…", "name": "일감" },
  "type": { "id": "…", "name": "버그", "kind": "bug" },
  "status": { "id": "…", "name": "진행 중", "kind": "in_progress" },
  "assignee": { "id": "…", "name": "김하나", "isProjectMember": true },
  "dueDate": "2027-01-05",
  "startedAt": "2026-12-29T01:00:00.000Z", "completedAt": null,
  "createdAt": "…", "updatedAt": "…", "canEdit": true
}
```

미완료 업무는 마감일이 빠른 순(없으면 맨 뒤), 같으면 등록이 늦은 순이다. 완료 업무는 완료일이 늦은 순이다.

## 7. 화면

휴대폰 폭을 먼저 맞추고 PC에서는 폭만 넓힌다. 빠른 등록 칸은 내 업무와 프로젝트 화면 위에 항상 보인다. 프로젝트 화면에서 등록하면 그 프로젝트가 기본값이다.

```
┌ 내 업무 ──────────────────────┐   ┌ 업무 상세 ────────────────────┐
│ [할 일을 적으세요…      ] [등록] │   │ 로그인 오류 확인                │
│  일감 ▾  기타 ▾  나 ▾  마감일 ▾  │   │ 상태 [진행 중 ▾]  유형 [버그 ▾] │
│                                │   │ 담당 [김하나 ▾]  마감 [1월 5일]  │
│ 지난 마감                       │   │ 시작 12월 29일   완료 -          │
│  로그인 오류 확인  일감 [진행 중▾]│   │ 설명                            │
│ 오늘                            │   │  …                              │
│  회의록 정리      일감 [할 일 ▾] │   │ 변경 이력                       │
│ 앞으로 / 마감일 없음             │   │  김하나 · 10:00                 │
│ [내 업무]  [프로젝트]  [설정]     │   │  상태: 할 일 → 진행 중           │
└────────────────────────────────┘   └────────────────────────────────┘
```

| 경로 | 화면 |
|---|---|
| /login, /links/[token], /password | 로그인, 가입·재설정, 비밀번호 변경 |
| / | 내 업무. "완료한 업무 보기"로 전환 |
| /projects, /projects/[id] | 프로젝트 목록·생성, 업무 목록(2단계에서 현황판 추가) |
| /projects/[id]/settings | 이름·설명·공개 범위, 멤버, 설정 이력 |
| /tasks/[id] | 업무 상세와 이력 |
| /settings | 내 이름·비밀번호, 로그아웃. 관리자는 멤버 목록·초대·재설정·내보내기·전체 설정 이력 |

## 8. 설치할 패키지

버전은 2026-12-29 npm 기준이다. TypeScript는 최신 7.1 대신 NestJS CLI가 쓰는 6.0으로 맞춘다.

| 위치 | 패키지 |
|---|---|
| web | next 16, react 19, react-dom 19, @tanstack/react-query 5, tailwindcss 4, @tailwindcss/postcss |
| api | @nestjs/common·core·platform-express 12, reflect-metadata, rxjs, drizzle-orm 0.45, pg 8, argon2, cookie-parser |
| contract | zod 4 |
| 개발용 | typescript 6.0, @nestjs/cli 12, @nestjs/testing, drizzle-kit, vitest 5, unplugin-swc, @swc/core, supertest, 각 @types |
| Docker 이미지 | node:24-slim, postgres:18 |

## 9. 확인 방법

- api 자동 테스트: 실제 PostgreSQL(테스트용 DB)에 붙여 권한표의 각 칸, 시작일·완료일 규칙, 이력 기록과 수정 차단, 링크 만료·재사용, 로그인 제한을 확인한다.
- 전체 확인: `docker compose up`으로 띄운 뒤 web 주소로 로그인 → 초대 → 가입 → 등록 → 상태 변경 → 이력 조회 API를 직접 호출한다.
- 화면 자동 테스트는 이 단계에 넣지 않는다. 요청하면 따로 진행한다.

## 10. 구현하는 사람이 정할 것

모듈·파일 나누기, 커서 형식, 화면 세부 모양과 색, 문구 세부, 테스트 도우미 구성.
