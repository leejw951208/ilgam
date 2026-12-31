---
paths:
  - "**/package.json"
  - "pnpm-lock.yaml"
  - "pnpm-workspace.yaml"
---
# 의존성

- 패키지 관리자는 pnpm만 사용한다. npm, yarn 사용 금지.
- `pnpm-lock.yaml`은 직접 편집하지 않는다. `pnpm install` / `pnpm add`로만 변경한다.
- 설치할 때 빌드 스크립트를 돌리는 패키지는 `pnpm-workspace.yaml`의 `allowBuilds`에 적힌 것만 허용한다.
