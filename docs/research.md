# 조사 결과: 업무 관리 도구와 PWA 제약

조사일: 2026-12-29. 가격과 한도는 각 서비스 공식 페이지에 표시된 값이다.

## 시사점

- 가격만으로는 차별화가 어렵다. 10명 안팎까지는 이미 무료인 서비스가 많다.
- 기회는 단순함과 모바일 사용성으로 보인다. 다만 불만 자료는 리뷰 사이트와 경쟁사 블로그 위주라 방향 참고용이다.
- 직접 설치형 중 Vikunja는 이미 컨테이너 하나로 설치되고 PWA로 홈 화면에 설치된다. 설치가 쉽다는 것과 PWA라는 것만으로는 차별화되지 않는다.
- Vikunja, Kan, Plane 모두 오프라인에서 업무를 볼 수 있다는 근거를 찾지 못했다. 남는 차이는 오프라인 조회, 좁은 기능 범위, 빠른 등록이다(가설).

## 서비스 비교

| 서비스 | 무료 한도 | 유료 시작가 (1인/월) | 참고 |
|---|---|---|---|
| [Jira](https://www.atlassian.com/software/jira/pricing) | 10명, 2GB, 자동화 월 150회 | $8.48 | 리뷰에서 복잡함·느림 불만이 반복됨 |
| [Trello](https://trello.com/pricing) | 10명, 보드 10개, 파일당 10MB | $5 (연결제), $6 (월결제) | 캘린더·타임라인·표 화면은 $10 요금제부터 |
| [Linear](https://linear.app/pricing) | 인원 무제한, 2팀, 이슈 250개 | $10 (연결제) | 모바일이 데스크톱보다 약하다는 리뷰 |
| [Plane](https://plane.so/pricing) | 12명 | $6 (연결제), $8 (월결제) | AGPL v3, 직접 설치 가능 |
| [Notion](https://www.notion.com/pricing) | 개인용, 파일당 5MB, 기록 7일 | ₩14,000 (월결제) | 범용 문서 도구 |
| [플로우](https://flow.team/kr/pricing) | 확인 못 함 | ₩9,000 (연결제) | 채팅·간트·위키·드라이브까지 포함 |
| [두레이](https://dooray.com/main/pricing/) | 25명 이하 | 페이지에 없음 | 프로젝트·메일·결재 묶음 |

## 서비스별 메모

- **Jira**: Standard $8.48, Premium $15.56. 승인 절차와 프로젝트 간 의존 관계는 Premium부터다. 가격 페이지 하단에 2026-12-03부터 사용량 기반 과금을 시작한다는 문구가 있다.
- **Trello**: 무료는 자동화 실행이 월 250회다. Premium은 연결제 $10, 월결제 $12.50이다.
- **Linear**: Basic $10, Business $16이며 둘 다 연결제 가격만 표시된다. 오프라인 사용은 리뷰에서 장점으로 꼽힌다.
- **Plane**: Business는 연결제 $13, 월결제 $15다. 직접 설치는 Docker와 Kubernetes를 지원한다. [저장소](https://github.com/makeplane/plane) 기준 구성은 React Router, Django, Node.js, PostgreSQL, Redis다.
- **Notion**: Plus ₩14,000, Business ₩30,000 (월결제 기준 표시).
- **플로우**: 5명까지 월 4만 5천 원(연결제)이다. 업무 화면은 현황판, 간트, 담당자별 보기이고 마감 전날과 지연 당일에 자동 알림이 있다.
- **[GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects)**: 표·보드·로드맵 화면, 사용자 정의 항목(최대 50개), 기본 자동화를 제공한다.

### 가벼운 오픈소스 도구

| 도구 | 형태 | 라이선스 | 참고 |
|---|---|---|---|
| [Vikunja](https://vikunja.io/features/) | 목록·칸반·간트·표 | AGPLv3 | 호스팅은 개인 월 4유로, 조직 1인 월 5유로 |
| [Kan](https://github.com/kanbn/kan) | 칸반 | AGPL-3.0 | Next.js 기반, Trello 가져오기 |
| [PLANKA](https://github.com/plankanban/planka) | 칸반 | 소스 공개(오픈소스 아님) | 휴대폰·태블릿 지원은 Pro |
| lific | 이슈 트래커 | 확인 못 함 | 로컬 우선, 단일 실행 파일, SQLite. 검색 결과 요약으로만 확인 |

Vikunja와 Kan의 설치 구성과 PWA 지원은 아래 절에 정리했다. PLANKA와 lific은 확인하지 못했다.

## 직접 설치형 도구: 설치 부담과 PWA 지원

문서와 저장소 코드로 확인했다. 직접 설치해 실행해 보지는 않았다.

| 도구 | 최소 설치 구성 | 홈 화면 설치 | 오프라인 |
|---|---|---|---|
| Vikunja | 컨테이너 1개 (SQLite 내장) | 지원 (PWA) | 화면만 뜨고 업무 데이터는 볼 수 없음 |
| Kan | 서비스 3개 (앱, 마이그레이션, PostgreSQL) | 설정 파일(manifest)만 있음 | 없음 |
| Plane (Community) | 서비스 13개, 2코어·메모리 4GB | 설정 파일(manifest)만 있음 | 확인 못 함 |

- **Vikunja** ([설치 문서](https://vikunja.io/docs/installing/)): docker run 한 번으로 뜬다. 기본 DB는 SQLite이고 MySQL, MariaDB, PostgreSQL도 지원한다. 실행 파일과 배포판 패키지도 제공한다. 프록시 없이도 동작한다. 화면은 PWA다(standalone 표시, 서비스 워커, 공유 대상 등록). 서비스 워커는 화면 파일만 캐시하고 API 요청은 항상 서버로 보낸다([코드](https://github.com/go-vikunja/vikunja/blob/HEAD/frontend/src/helpers/runtimeCache.ts)). 공식 모바일 앱은 기본 기능만 지원한다고 문서에 적혀 있다.
- **Kan** ([설치 문서](https://docs.kan.bn/self-hosting/introduction)): 저장소를 받아 .env를 채우고 docker compose로 띄운다. 필수 설정은 4개다. 파일 첨부는 S3 호환 저장소가 있어야 켜진다. 메일 서버는 선택이지만 초대, 비밀번호 재설정, 알림이 메일로 나간다. 홈 화면용 설정 파일은 있으나 서비스 워커는 저장소에서 찾지 못했다.
- **Plane** ([설치 문서](https://developers.plane.so/self-hosting/methods/docker-compose)): Community Edition [구성 파일](https://github.com/makeplane/plane/blob/HEAD/deployments/cli/community/docker-compose.yml)에 서비스가 13개다(PostgreSQL, Valkey, RabbitMQ, MinIO 포함). 요구 사양은 2코어·메모리 4GB이고 운영에는 8GB를 권장한다(Commercial Edition 설치 기준으로 적힌 수치). 웹에 manifest와 서비스 워커 파일이 있으나 등록하는 코드는 찾지 못했다. [모바일 앱](https://plane.so/mobile)은 Community Edition을 지원하지 않고, 직접 설치한 서버에서는 푸시 알림이 안 된다.

## 한국어 지원

저장소의 번역 파일로 확인했다.

| 도구 | 한국어 |
|---|---|
| Vikunja | 있음. 영어 1,670개 문구 중 913개(약 55%) 번역 |
| Plane | 있음. 번역 완성도는 확인 못 함 |
| Kan | 없음 (11개 언어 중 한국어 없음) |

## 메신저 웹훅

웹훅 주소로 메시지를 보내면 채팅방에 글이 올라오는 방식이다. 조사한 메신저 모두 이 방식을 지원하지만 본문 형식이 조금씩 다르다.

| 메신저 | 본문 형식 | 확인 수준 |
|---|---|---|
| [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) | text | 공식 문서 |
| [Mattermost](https://docs.mattermost.com/developers/integrate/webhooks/incoming) | text (Slack 호환) | 공식 문서 |
| [Google Chat](https://developers.google.com/workspace/chat/quickstart/webhooks) | text | 공식 문서 |
| [Discord](https://docs.discord.com/developers/resources/webhook) | content. 주소 끝에 /slack을 붙이면 text | 공식 문서 |
| [Teams](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook) | 문서 예시는 text, 샘플 코드는 Adaptive Card | 공식 문서. text만으로 되는지는 확인 못 함 |
| [잔디](https://support.jandi.com/en/articles/connect-incoming-webhook-21bc249f) | body. Accept 헤더에 전용 값 필요 | 공식 지원 문서(검색 요약, 오래된 페이지) |
| [네이버웍스](https://developers.worksmobile.com/jp/docs/webhook) | body 안에 text | 일본어 공식 문서(검색 요약). 한국어 문서는 못 찾음 |
| [카카오워크](https://blog.kakaowork.com/269) | text, blocks | 공식 블로그(검색 요약). 요청 규격은 확인 못 함 |
| 두레이 | botName, text로 보임 | 공식 문서를 찾지 못함 |

- Teams의 기존 커넥터 방식 웹훅은 2026년 5월에 종료됐고, 지금은 Workflows 앱으로 웹훅을 만든다.
- 웹훅은 채팅방 단위다. 개인에게 따로 보내려면 메신저별 봇 API가 필요하다.
- 직접 발송해 확인한 것은 없다.

## 공휴일 데이터

- 공공데이터포털의 [한국천문연구원 특일 정보 API](https://www.data.go.kr/data/15012690/openapi.do)가 공휴일을 제공한다. 활용 신청으로 인증키를 받아야 호출할 수 있다.
- 임시공휴일과 대체공휴일이 이 API에 포함되는지는 공식 명세로 확인하지 못했다.
- 설치하는 사람마다 인증키를 받게 하면 설치가 번거로워진다. 그래서 목록을 앱에 담아 배포하는 방식을 택했다.

## 사용자 불만

- **Jira**: 단순한 일에도 항목과 절차가 많다, 티켓 하나 여는 데 몇 초씩 걸린다는 리뷰가 반복된다([G2](https://www.g2.com/products/jira/reviews), [Capterra](https://www.capterra.com/p/19319/JIRA/reviews/)). 규모가 커지면 값을 하지만 작은 팀에는 과하다는 평도 있다.
- **Linear**: 모바일 앱이 데스크톱보다 약하다, 통계가 얕다, 비개발 직군이 쓰다 포기했다는 리뷰가 있다([G2](https://www.g2.com/products/linear/reviews)). 작은 팀의 만족도는 대체로 높다.
- **Trello**: 무료는 10명·보드 10개에서 막힌다([Atlassian 커뮤니티](https://community.atlassian.com/forums/Trello-questions/BUG-10-collaborator-limit/qaq-p/3101172)). 카드가 많아지면 찾기 어렵다는 지적은 경쟁사 글에서 나온 것이다.

리뷰 사이트 발췌와 경쟁사 블로그가 대부분이다. Reddit 같은 1차 자료는 직접 확인하지 못했다.

## PWA 제약

- **푸시 알림**: iOS는 16.4 이상에서 [홈 화면에 추가한 웹 앱만](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) 푸시를 받는다. 앱 설정(manifest)의 display가 standalone 또는 fullscreen이어야 하고, 권한 요청은 사용자가 버튼을 누른 때에만 할 수 있다.
- **저장 공간**: 기기에 저장한 데이터는 [브라우저가 지울 수 있다](https://webkit.org/blog/14403/updates-to-storage-policy/). 전체 한도를 넘거나, 기기 저장 공간이 부족하거나, 오래 쓰지 않으면 덜 쓴 사이트부터 지워진다. 영구 저장을 요청할 수 있지만 허용이 보장되지는 않는다. 원본은 서버에 둬야 한다.
- **백그라운드 동기화**: [Background Sync](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API)는 일부 주요 브라우저가 지원하지 않는다. 오프라인 편집을 넣으려면 앱을 다시 열 때 동기화하는 방식이 필요하다.

## 확인하지 못한 것

- 국내 소규모 팀의 도구 이용 현황. 찾은 자료는 국내 협업툴 8종의 모바일 앱 이용만 다루고 Jira·Notion은 빠져 있다.
- 플로우의 무료 한도, 두레이의 유료 가격.
- Background Sync의 브라우저별 지원 여부.
- Vikunja, Kan, Plane을 실제로 설치했을 때의 사용성. 문서와 코드만 읽었다.
- Plane 웹의 서비스 워커가 실제로 동작하는지.
- Plane의 한국어 번역 완성도.
- 메신저 웹훅의 실제 동작. 문서만 읽었고 발송해 보지 않았다.
- 카카오워크와 두레이 웹훅의 요청 규격.
