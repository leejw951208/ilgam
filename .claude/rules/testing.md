# 테스트

## 공통
- 실사용 DB `ilgam`과 실사용 서버는 보기만 한다. 쓰기 시험은 `ilgam_dev`에서 한다.
- 화면을 바꿨으면 `agent-browser` CLI로 모바일 폭과 PC 폭을 확인한다. 처음 쓸 때 `agent-browser skills get core`로 사용법을 확인한다.

## 로컬
- DB 기동: `pnpm db:up` (PostgreSQL 18, 127.0.0.1:5433)
- `pnpm test`·`pnpm typecheck`·`pnpm build`를 돌린 뒤, `pnpm dev`(화면 3000, API 4000)로 띄워 바꾼 API와 화면을 확인한다.
- `pnpm test`는 `ilgam_test`를 쓰고, 테스트마다 테이블을 비운다.
- 개발 DB의 첫 관리자: `admin` / `admin-password`. 첫 로그인에서 비밀번호를 바꾼다.
- 로그인: `POST /api/auth/login` `{ loginId, password }`
