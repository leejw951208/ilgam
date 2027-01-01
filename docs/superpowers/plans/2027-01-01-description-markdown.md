# 업무 설명 마크다운 구현 계획

**목표:** 업무 상세의 설명을 마크다운으로 그리고, 설명 칸을 보기와 고치기로 나눈다.

**설계:** [2027-01-01-description-markdown-design.md](../specs/2027-01-01-description-markdown-design.md)

**방식:** `react-markdown`에 `remark-gfm`·`remark-breaks`를 붙인 `Markdown` 컴포넌트를 하나 만들고, 업무 상세의 설명이 이것으로 보기를 그린다. 서버·DB·응답 형식은 바꾸지 않는다.

## 지킬 것

- 패키지는 `apps/web`에 `pnpm add`로 넣는다. `react-markdown`, `remark-gfm`, `remark-breaks`와, 검토 뒤에 더한 `remark-cjk-friendly`, `remark-cjk-friendly-gfm-strikethrough`까지 다섯이다.
- 취소선은 `~~`만 쓰고(`singleTilde: false`), 줄바꿈은 한 번만 바꿔도 유지한다.
- HTML을 직접 넣지 않는다(`dangerouslySetInnerHTML`, `rehype-raw`를 쓰지 않는다).
- 이미지는 그리지 않고 링크로 보인다. 링크는 새 창으로 열고 `rel="noopener noreferrer"`를 붙인다.
- 제목은 h3부터 그린다.
- 저장 방식은 그대로다. 칸을 벗어나거나 화면이 사라질 때 `useDraft`가 저장한다.
- `plugins/ilgam/server.mjs`는 `apps/mcp`를 빌드해 만든다.

## 눈여겨볼 것

- `1~2일, 3~4건`처럼 `~`가 두 번 나와도 취소선이 되지 않는가
- 설명에 적은 `<script>`나 `javascript:` 링크가 글자로만 남는가
- 링크를 누르거나 글자를 끌어 고를 때 입력 칸으로 바뀌지 않는가
- 저장이 끝나기 전에 보기로 돌아왔을 때 옛 글이 잠깐 보이지 않는가
- 긴 표와 긴 코드 줄이 모바일 폭에서 상세 창을 옆으로 밀지 않는가

## 작업

### 1. 마크다운 그리기

- [x] `apps/web`에 패키지 셋 추가
- [x] `apps/web/components/markdown.test.tsx`: 목록, 줄바꿈, `~`, `~~`, HTML, 위험한 주소, 이미지, 링크, 제목, 표, 체크 목록. `vitest.config.ts`의 include에 `components/**/*.test.tsx`를 더한다
- [x] `apps/web/components/markdown.tsx`: `Markdown({ children }: { children: string })`
- [x] `apps/web/app/globals.css`: `.markdown` 모양(목록, 제목, 코드, 인용, 표, 링크, 체크 목록)

### 2. 설명 칸

- [x] `apps/web/components/task-detail.tsx`의 `DescriptionEditor`: 보기(마크다운)와 고치기(입력 칸). 누르면 고치기, 벗어나면 저장하고 보기. 링크·체크 상자를 누르거나 글자를 고를 때는 그대로 둔다. 빈 설명 안내, 초점을 받을 때만 보이는 "설명 고치기" 버튼
- [x] agent-browser로 모바일 폭과 PC 폭 확인
- [x] 독립 검토에서 나온 것 보완: 누르는 도중에 보기로 바뀌어 아래 단추가 눌리지 않던 문제, 주소 뒤에 붙은 조사, 링크 안의 이미지, HTML 덩어리의 줄바꿈, 섞인 체크 목록, 조사 앞 굵게

### 3. MCP 플러그인과 문서

- [x] `apps/mcp/src/index.ts`: `create_task`·`update_task`의 설명 안내. 빌드, 플러그인 버전 0.4.1
- [x] PRD 7.2의 2에 한 줄
- [x] `pnpm test`·`pnpm typecheck`·`pnpm build`
