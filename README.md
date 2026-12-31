# 일감

자기 서버에 직접 설치해 쓰는 한국어 업무 기록·관리 도구입니다. 제목 한 줄로 업무를 적고, 프로젝트 현황판에서 함께 봅니다.

- 프로젝트, 묶음, 상태, 유형, 담당자, 마감일로 업무를 정리하고 변경 이력을 남깁니다.
- 휴대폰 홈 화면에 설치하고, 열어 본 업무를 오프라인에서도 봅니다.
- 마감일 달력에 공휴일을 표시하고, Slack 채널로 배정·완료·마감 전날 알림을 보냅니다.
- 업무에 댓글을 달고 파일을 붙이며, 배정·댓글·마감 전날을 각자의 기기에 푸시 알림으로 받습니다.

## 필요한 것

- Docker와 Docker Compose 2.24 이상, Git
- 인터넷에서 쓰려면 도메인과 HTTPS ([HTTPS 준비](#https-준비))

## 설치

```sh
git clone https://github.com/leejw951208/ilgam.git
cd ilgam
cp .env.example .env
```

`.env`를 열어 값을 정합니다.

| 값 | 설명 |
|---|---|
| `APP_URL` | 브라우저에서 접속하는 주소. 예: `https://ilgam.example.com`. 실제 주소와 다르면 로그인할 수 없습니다 |
| `ADMIN_ID` | 첫 관리자 아이디. 영문 소문자, 숫자, `. _ -`로 3~30자 |
| `ADMIN_PASSWORD` | 첫 관리자 비밀번호. 10자 이상. **꼭 적어야 합니다** |
| `POSTGRES_PASSWORD` | DB 비밀번호. 영문과 숫자로만 정합니다 |

`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`는 처음 설치할 때만 적용됩니다. 설치한 뒤에는 `.env`에서 바꾸지 마세요.

```sh
docker compose up -d --build
```

처음에는 이미지를 만드느라 몇 분 걸릴 수 있습니다. 뜨지 않으면 `docker compose logs api`에서 이유를 확인합니다.

## 첫 로그인

`APP_URL`로 접속해 `ADMIN_ID`와 `ADMIN_PASSWORD`로 로그인하고 새 비밀번호를 정합니다. "기본 프로젝트"가 만들어져 있어 바로 업무를 적을 수 있습니다.

함께 쓸 사람은 설정 화면에서 초대 링크를 만들어 직접 보냅니다. 링크는 7일 동안 한 번 쓸 수 있습니다.

## HTTPS 준비

홈 화면 설치, 오프라인 조회, 푸시 알림은 HTTPS에서만 동작합니다. 로그인 정보도 보호되므로 인터넷에서 쓸 때는 꼭 준비하세요. 도메인을 서버에 연결하고, HTTPS를 처리하는 프로그램(리버스 프록시)이 3000 포트로 넘기게 합니다.

같은 서버에 설치한 [Caddy](https://caddyserver.com/docs/)를 쓰면 인증서를 자동으로 받습니다. `Caddyfile`은 이렇게 씁니다.

```
ilgam.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

`.env`의 `APP_URL`을 `https://ilgam.example.com`으로 바꾸고 `docker compose up -d`를 실행합니다.

3000 포트는 기본적으로 모든 네트워크에 열려 있어 HTTPS를 거치지 않고도 접속됩니다. 프록시를 쓰면 `docker-compose.override.yml` 파일을 만들어 서버 안에서만 접속되게 막으세요. Docker가 연 포트는 서버의 방화벽 설정(ufw 등)으로 막히지 않을 수 있습니다.

```yaml
services:
  web:
    ports: !override
      - '127.0.0.1:3000:3000'
```

파일을 만든 뒤 `docker compose up -d`를 다시 실행합니다.

## 업데이트

먼저 [백업](#백업)한 뒤 실행합니다. DB 구조는 서버가 뜰 때 자동으로 바뀝니다.

```sh
git pull
docker compose up -d --build
```

## 백업

실행 중에 그대로 백업할 수 있습니다. 설치한 폴더에서 실행합니다.

```sh
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > ilgam.dump.part && mv ilgam.dump.part "ilgam-$(date +%Y%m%d-%H%M%S).dump"
```

`ilgam-날짜-시각.dump` 파일이 생기면 성공입니다. `ilgam.dump.part`만 남았으면 실패한 것이니 쓰지 마세요.

백업 파일에는 모든 업무와 계정 정보, 업무에 붙인 파일이 들어 있습니다. 파일을 많이 붙였으면 백업 파일도 그만큼 커집니다. 다른 사람이 볼 수 없는 곳에, 서버가 고장 나도 남도록 다른 기기에 옮겨 두세요. `.env`는 백업 파일에 들어 있지 않으니 따로 보관합니다.

## 복원

**지금 있는 내용은 모두 지워지고 백업한 때로 돌아갑니다.** 남길 내용이 있으면 먼저 백업하세요. 새 서버로 옮길 때는 [설치](#설치)에서 `.env`까지 준비한 뒤 아래를 실행합니다. 백업했을 때와 같거나 더 새로운 버전에 복원해야 합니다.

```sh
# 1. DB만 켜 두고 앱을 멈춘다
docker compose up -d --wait db
docker compose stop api web

# 2. DB를 비운다
docker compose exec -T db sh -c 'dropdb --if-exists --force -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'

# 3. 백업을 넣는다. 파일 이름은 실제 이름으로 바꾼다
docker compose exec -T db sh -c 'pg_restore --no-owner --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < ilgam-20270101-090000.dump

# 4. 앱을 켠다
docker compose up -d --build
```

3번에서 오류가 나면 4번으로 넘어가지 말고, 다른 백업 파일로 2번부터 다시 합니다. 복원한 뒤에는 백업할 때 쓰던 아이디와 비밀번호로 로그인합니다.

## 관리자 비밀번호 재설정

```sh
docker compose exec api node dist/cli.js reset-admin-password
```

임시 비밀번호가 나옵니다. 로그인하면 새 비밀번호를 정합니다. 멤버의 비밀번호는 관리자가 설정 화면에서 재설정 링크를 만들어 보냅니다.

## Claude Code에서 쓰기 (MCP)

Claude Code에서 "내 업무 보여 줘", "이 버그를 일감에 등록해 줘"처럼 말로 일감을 쓸 수 있습니다. 업무를 보고, 등록하고, 고치고, 댓글을 답니다. 삭제와 설정은 할 수 없습니다.

1. 일감의 설정 > 개인 토큰에서 토큰을 만들고 값을 복사합니다. 값은 만들 때 한 번만 보입니다.
2. Claude Code를 쓰는 컴퓨터에 이 저장소를 받아 MCP 서버를 빌드합니다. Node.js 24 이상과 pnpm이 필요합니다.

   ```sh
   pnpm install
   pnpm --filter @ilgam/contract build && pnpm --filter @ilgam/mcp build
   ```

3. Claude Code에 등록합니다. 주소와 토큰, 저장소 경로는 실제 값으로 바꿉니다.

   ```sh
   claude mcp add ilgam -e ILGAM_URL=https://ilgam.example.com -e ILGAM_TOKEN=ilgam_... -- node /path/to/ilgam/apps/mcp/dist/index.js
   ```

토큰은 그 사람의 권한 그대로 동작합니다. 쓰지 않는 토큰은 설정에서 끊으세요. 비밀번호를 바꾸면 토큰도 모두 끊깁니다.

## 개발

Node.js 24 이상과 pnpm이 필요합니다.

```sh
pnpm install
pnpm db:up   # DB만 띄운다 (127.0.0.1:5433)
pnpm dev     # 화면 http://localhost:3000, API http://localhost:4000
```

개발 DB의 첫 관리자는 `admin` / `admin-password`입니다. 확인은 `pnpm test`, `pnpm typecheck`, `pnpm build`로 합니다. 기능 범위와 설계는 [docs](docs)에 있습니다.
