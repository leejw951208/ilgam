---
paths:
  - "apps/api/drizzle/**"
  - "apps/api/src/db/schema.ts"
---
# 마이그레이션

- 스키마 변경은 `apps/api/src/db/schema.ts`를 고친 뒤 `pnpm --filter @ilgam/api db:generate`로 SQL 파일을 만든다. SQL과 `meta/` 스냅샷·저널은 손으로 수정하지 않는다.
- 생성된 SQL은 서버가 뜰 때 `openDb`가 적용한다.
- 이미 `main`에 병합된 마이그레이션은 고치지 않는다. 설치한 서버에 적용돼 있다.
- 테이블을 추가하면 `apps/api/test/helpers.ts`의 비우기 목록도 확인한다.
