# 작업 프로세스

## 브랜치
- `main` 하나를 기준으로 한다. 티켓 없이 작업한다.
- 작업 브랜치 이름: `{타입}/{짧은-영문-설명}` (예: `feature/backup-docs`)
  - `feature` 기능 / `fix` 버그 수정 / `docs` 문서 / `test` 테스트 / `chore` 그 밖의 작업

## 작업 순서
1. `docs/PRD-ilgam.md`에서 범위와 우선순위를 확인한다. "하지 않는 것"에 있는 기능은 먼저 묻는다.
2. `main`을 기반으로 작업 브랜치를 만든다.
3. 작업 → 로컬 테스트. 기능 범위가 바뀌면 PRD도 고친다.
4. (요청 시) 커밋 → 푸시 → `main` PR 생성 → 병합 → 로컬 `main` 최신화 → 브랜치 삭제

## 문서
- 문서와 코드 주석은 한국어로 쓴다.
- 설계는 `docs/superpowers/specs/`, 계획은 `docs/superpowers/plans/`에 둔다.
