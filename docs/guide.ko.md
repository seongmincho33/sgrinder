# sgrinder 가이드

[English](guide.md) | **한국어**

[README](readme/README.ko.md)에 다 담지 못한 설정, 스크립트, AI 연결의 상세 설명입니다. 성능과 정확도 측정은 [benchmarks.md](benchmarks.md)(영어)에 있습니다.

## 설계 원칙

- **테스트는 반드시 끝난다.** 시간이 다 되면 새 반복을 멈추고, 진행 중인 요청은 `graceful_stop` 동안만 기다린 뒤 강제로 끊습니다. `graceful_stop` 이상 기다리다 끊긴 요청은 에러(`no response`)로 세고, 기다린 시간을 응답 시간으로 셉니다. 그보다 짧게 기다린 요청은 서버 문제라고 볼 수 없어서 미완료로 따로 알려 줍니다. 응답 없는 서버나 무한 루프 스크립트도 테스트를 붙잡지 못합니다.
- **잘못된 테스트는 빨리 끝낸다.** `init`이 연달아 실패하면(성공한 vuser 없이 처음 5명이 모두 실패하거나, 전원이 실패하면) 테스트를 `init_failed`로 끝내고 종료 코드 1을 돌려줍니다. 로그인 비밀번호가 틀린 채로 몇 분 동안 0건짜리 테스트를 돌리지 않습니다.
- **에러는 숨기지 않고 분류한다.** 연결 실패, 타임아웃, HTTP 4xx/5xx, 스크립트 에러를 따로 집계하고, 새 스크립트 에러는 실행 중 바로 보여줍니다. 어떤 에러도 프로세스를 죽이지 않습니다.
- **통계는 정확하게.** 요청별 HDR 히스토그램을 병합해서 p50/p90/p95/p99를 계산합니다. 백분위의 평균을 내지 않습니다.
- **설치와 설정이 단순하다.** 단일 바이너리, 설정 파일 없음.

## Docker Compose 로 띄우기

nGrinder 와 같은 배치입니다. **컨트롤러** 한 대(웹 UI, 스크립트 저장소, 결과 집계)와 부하를 만드는 **에이전트** 여러 대.

```bash
docker compose up -d --build --scale agent=3          # http://localhost:7777
docker compose --profile demo up -d --scale agent=3   # 연습용 대상 서버(target:8080)까지
docker compose logs -f controller
docker compose down                                   # 데이터는 sgrinder-data 볼륨에 남음
```

- 이미지 하나(`sgrinder:local`, 약 50 MB)를 역할만 바꿔 씁니다: `serve`, `agent`, `target`, `run`. 웹 → Rust → distroless 3단계 빌드입니다.
- 에이전트는 컨트롤러의 7777 포트로 **나가는 연결 하나(WebSocket)**만 엽니다. 에이전트 쪽에 열어 둘 포트가 없어서 방화벽·NAT 뒤에 둬도 됩니다.
- 에이전트들의 1초 구간 HDR 히스토그램을 컨트롤러가 그대로 합칩니다. 에이전트가 몇 대든 p95/p99 가 정확합니다.
- 컨트롤러와 연결이 끊긴 에이전트는 테스트를 바로 멈춥니다. 감시 없이 부하가 계속 나가는 일이 없습니다.

### 다른 서버에서 에이전트만 띄우기

대상 서버 가까이에 있는 머신에서:

```bash
# 이미지를 옮기거나 (컨트롤러 쪽에서)
docker save sgrinder:local | ssh load-01 docker load
# 그 머신에서 저장소를 받아 --build 로 직접 빌드해도 됩니다
SGRINDER_CONTROLLER=http://controller.example:7777 SGRINDER_REGION=seoul \
  docker compose -f compose.agent.yml up -d --scale agent=4
```

`SGRINDER_AGENT_NAME` 으로 화면에 보일 이름을 정할 수 있습니다(기본: 컨테이너 호스트 이름). 리전을 붙여 두면 새 테스트 화면에서 리전으로 에이전트를 고를 수 있습니다.

에이전트는 스크립트와 비밀값을 받으므로, 컨트롤러는 믿을 수 있는 에이전트에만 일을 줍니다. 컨트롤러의 **에이전트 키**를 보여 주거나, 에이전트 화면에서 승인하면 됩니다. `docker-compose.yml` 의 에이전트와 `sgrinder start` 의 에이전트는 키를 알아서 받습니다. 다른 컴퓨터의 에이전트는 띄운 뒤 하나씩 승인하거나, 양쪽에 같은 키를 주세요.

```bash
openssl rand -hex 32     # 두 컴퓨터의 compose 파일 옆 .env 에 넣습니다
# SGRINDER_AGENT_KEY=...
```

컨트롤러에 `SGRINDER_REQUIRE_APPROVAL=true` 를 주면 키가 있어도 모든 새 에이전트가 승인을 기다립니다. 키는 모르는 에이전트를 막을 뿐 로그인이 아닙니다. 웹 화면을 열 수 있는 사람은 에이전트도 승인할 수 있으니, 포트는 믿을 수 있는 네트워크에만 여세요.

### 서버의 네트워크를 그대로 쓰는 에이전트 (Linux)

기본 설정에서는 Docker가 에이전트마다 따로 네트워크를 주고, 밖으로 나갈 때 주소를 바꿉니다(NAT). 대부분의 테스트는 이대로 괜찮습니다. Linux 서버에서는 에이전트가 서버의 네트워크를 바로 쓰게 할 수 있습니다.

```bash
SGRINDER_CONTROLLER=http://controller.example:7777 \
  docker compose -f compose.agent.yml -f compose.host-network.yml up -d --scale agent=4
# 한 컴퓨터에 모두 띄울 때:
docker compose -f docker-compose.yml -f compose.host-network.yml up -d --scale agent=4
```

언제 쓰면 좋은지는 [직접 잰 결과(영어)](benchmarks.md#docker-networks-december-27-2026)를 따릅니다.

| 테스트 | Docker 기본 네트워크 | 서버 네트워크 |
|---|---|---|
| 초당 약 5,000건까지 | 괜찮음 | 차이 없음 |
| 코어 하나로 낼 수 있는 최대 부하 | 약 10% 낮음 | 같은 서버에서 컨테이너 없이 돌릴 때보다 약 1% 낮음 |
| **한 서버에 에이전트가 여러 개이고, 대상 서버가 요청마다 연결을 끊음** | **쓰지 마세요. 속도가 크게 떨어지고 응답 시간이 틀립니다** | 이 방식을 쓰세요 |

마지막 경우에는 연결 시도가 중간에 사라져 1초 이상 뒤에 다시 보내지고, 보고서에는 대상 서버가 느린 것처럼 나옵니다. 에이전트들의 연결이 Docker의 주소 변환에서 서로 부딪히는 것으로 보입니다. 한 서버에 에이전트가 하나일 때는 이 문제가 없었습니다.

서버 네트워크를 쓰면 달라지는 점:

- 에이전트만 옮깁니다. 웹 화면은 로그인이 없으므로 따로 있는 네트워크에 그대로 둡니다.
- `controller`, `target` 같은 Compose 서비스 이름을 쓸 수 없습니다. 대신 `127.0.0.1`에 열린 포트로 연결하며, `BASE_URL`과 `TARGET_URL`도 직접 정하지 않으면 그렇게 됩니다.
- 스크립트가 그 서버 안에서만 열린 서비스(예: `127.0.0.1`의 데이터베이스)에도 접속할 수 있습니다.
- 이웃 서버 찾기가 서버의 진짜 네트워크를 봅니다. 대역을 직접 넣지 않아도 됩니다.
- 모든 에이전트가 서버의 나가는 포트를 나눠 씁니다. 대상 주소 하나에 동시에 약 28,000개 연결이 기본 한도입니다. 더 필요하면 서버에서 `sudo sysctl -w net.ipv4.ip_local_port_range="1024 65535"`로 넓히세요. 기본 설정에서는 compose 파일이 컨테이너마다 넓혀 줍니다.
- Docker Compose 2.24.4 이상이 필요합니다.

Mac이나 Windows의 Docker Desktop에서는 쓰지 마세요. Docker가 작은 가상 컴퓨터 안에서 돌기 때문에, 에이전트가 내 컴퓨터가 아니라 그 가상 컴퓨터의 네트워크를 쓰게 됩니다. `sgrinder start`나 Docker 없이 띄운 에이전트를 쓰세요.

### 바이너리로 직접

```bash
sgrinder start
```

내 컴퓨터에서 컨트롤러, 웹 화면, 에이전트 하나를 함께 켜고 브라우저를 엽니다. 스크립트와 결과는 홈 폴더의 `.sgrinder` 에 저장됩니다(`--data-dir` 로 바꿀 수 있습니다). `--listen 0.0.0.0:7777` 을 주지 않으면 내 컴퓨터에서만 접속됩니다. 이 옵션을 주면 다른 컴퓨터의 에이전트도 붙을 수 있습니다.

릴리스 묶음에는 웹 화면이 들어 있습니다. 소스에서 빌드했다면 `cd web && npm ci && VITE_API=http npm run build` 로 웹 화면을 한 번 빌드하고 `--web-dir web/dist` 를 붙이세요.

따로 띄우려면:

```bash
sgrinder serve --listen 0.0.0.0:7777 --web-dir web/dist --data-dir ./data
sgrinder agent --controller http://127.0.0.1:7777 --region seoul --key-file ./data/agent.key
```

| 환경 변수 | 명령 | 뜻 |
|---|---|---|
| `SGRINDER_LISTEN` | start, serve | 들을 주소 (기본 `127.0.0.1:7777`, 이미지는 `0.0.0.0:7777`) |
| `SGRINDER_WEB_DIR` | start, serve | 빌드된 웹 UI 폴더. 없으면 API 만 |
| `SGRINDER_DATA_DIR` | start, serve | 스크립트와 끝난 테스트 저장 위치. 없으면 메모리에만 |
| `SGRINDER_AGENT_KEY` | start, serve, agent | 승인 없이 에이전트를 붙이는 키. 없으면 컨트롤러가 데이터 폴더의 `agent.key` 에 만듦 |
| `SGRINDER_AGENT_KEY_FILE` | serve, agent | 키를 두거나 읽을 다른 파일 |
| `SGRINDER_REQUIRE_APPROVAL` | serve | 키가 있어도 새 에이전트 승인 필요 |
| `SGRINDER_ALLOWED_HOSTS` | start, serve | 웹 화면을 열 때 쓸 수 있는 호스트 이름(쉼표로 구분). 같은 컴퓨터의 리버스 프록시 뒤에 둘 때 필요 |
| `SGRINDER_SECRET_KEY` | serve | 저장된 Claude API 키를 암호화하는 키. 없으면 `data/secret.key` 를 만듦 |
| `SGRINDER_CONTROLLER` | agent | 컨트롤러 주소 |
| `SGRINDER_REGION` / `SGRINDER_AGENT_NAME` | agent | 리전, 이름 |
| `SGRINDER_NO_DISCOVERY` | agent | 주변 서버 찾기 거절 |

### 컨트롤러가 아직 안 하는 것

대상 서버는 모니터링하지 않고, 에이전트를 자동으로 업데이트하지도 않습니다. 대상 서버는 쓰고 있는 모니터링 도구로 함께 보고, 컨트롤러를 올릴 때는 에이전트도 새 이미지로 다시 띄우세요. 프로토콜 버전이 다른 에이전트는 연결을 거절합니다. 옛 에이전트가 IP 고정 같은 설정을 무시하면 엉뚱한 서버로 부하가 갈 수 있기 때문입니다.

테스트 기록은 끝난 뒤 `data/tests/*.json` 에 저장되며, 실행 중에 컨트롤러가 재시작되면 그 테스트는 실패로 남습니다.

## 스크립트 (Lua 5.4)

```lua
options = {
  vusers = 50,          -- 가상 사용자 수
  duration = "30s",     -- 테스트 시간
  ramp_up = "5s",       -- 이 시간 동안 vuser를 고르게 시작
  -- iterations = 100,  -- vuser당 반복 횟수 (선택)
  -- rate = 500,        -- 초당 500번 run() 을 시작 (도착률 모델, vusers 는 최대 일꾼 수)
  -- graceful_stop = "5s", timeout = "30s", insecure = false
}

function init(vu)       -- 선택: vuser마다 한 번 (로그인 등)
end

function run(vu)        -- 필수: 반복 실행
  local res = http.get("http://127.0.0.1:8080/", { name = "home" })
  check(res.status == 200, "home returns 200")

  local r2 = http.post("http://127.0.0.1:8080/orders", json.encode({ id = vu.id }), {
    name = "create order",
    headers = { ["content-type"] = "application/json" },
  })
  local data = json.decode(r2.body)
  sleep(0.1)
end
```

| API | 설명 |
|---|---|
| `http.get/head/delete(url, opts)` | `opts`: `name`, `headers`, `timeout`(초), `discard_body` |
| `http.post/put/patch(url, body, opts)` | 위와 같음 |
| `http.request{method=, url=, body=, ...}` | 임의 메서드 |
| `http.clear_cookies()` | 이 vuser의 쿠키를 비움. vuser마다 서버가 준 쿠키를 따로 보관했다가 자동으로 돌려보내므로 `init`에서 한 로그인이 유지됩니다. 스크립트에서 `cookie` 헤더를 직접 넣은 요청에는 그 값만 보냅니다 |
| 응답 | `status`(실패 시 0), `ok`, `body`, `headers`, `size`, `duration_ms`, `error` |
| `check(조건, 이름, res)` | 통과율을 집계하고 조건을 boolean으로 반환. `res` 를 주면 실패할 때 그 요청·응답을 실패 샘플로 남김 |
| `sleep(초)` | 비동기 대기 (스레드를 막지 않음) |
| `json.encode / json.decode` | JSON 변환. JSON `null`은 `nil`이 된다 |
| `json.null` | 값을 명시적으로 `null`로 보낼 때 |
| `json.array(t)` | 빈 테이블을 `{}` 대신 `[]`로 보낼 때 (`json.array()`는 빈 배열) |
| `url.encode(s)` | 쿼리 값 퍼센트 인코딩 (한글 포함) |
| `vu.id`, `vu.iteration` | vuser 번호, 현재 반복 번호 |
| `param` | 웹 화면 고급 설정의 `param` 에 적은 문자열. 명령줄에서는 빈 문자열 |
| `env.NAME` | 읽기 전용 변수. CLI `-e NAME=값`, 웹 설정의 전역 변수·비밀값, 테스트별 덮어쓰기. 없으면 `nil` |
| `data.csv(경로)` / `data.text` / `data.json` | 스크립트 옆 파일을 한 번만 읽어 모든 vuser 가 공유. `#d`, `d:get(i)`, `d:next()`(에이전트끼리 겹치지 않게 나눠 순서대로), `d:random()`, `d:for_vu(vu)`(vuser 마다 고정 행). csv 행은 첫 줄 이름으로 된 테이블 |

```lua
local users = data.csv("resources/users.csv")   -- id,password
function init(vu) vu.user = users:for_vu(vu) end
function run(vu)
  local r = http.post(env.BASE_URL .. "/login", json.encode(vu.user),
    { headers = { authorization = "Bearer " .. env.API_TOKEN } })
  check(r.status == 200, "login ok", r)
end
```

- **도착률 모델** (`rate`, CLI `--rate 500`): 서버가 느려져도 초당 N번씩 시작합니다. vuser 가 모두 바쁘면 기다리지 않고 "시작 못 한 반복"으로 셉니다 (coordinated omission 방지).
- **실패 샘플**: 실패한 요청은 (요청 이름, 에러)마다 5건, 전체 200건까지 요청·응답 헤더와 본문 앞 4KB 를 남깁니다. 비밀값과 `authorization`·`cookie` 같은 헤더는 `••••` 로 가립니다.
- **IP 고정 호스트** (웹): 도메인으로 가는 요청을 정한 IP로 보냅니다. hosts 파일의 한 줄과 같아서, DNS를 바꾸지 않고 스테이징 서버를 시험할 수 있습니다. `Host` 헤더와 TLS 인증서 확인에는 도메인을 그대로 씁니다. 스크립트 검증에도 적용되고, 고정이 있는 테스트는 `HTTP_PROXY` 설정을 쓰지 않습니다.
- **자동 중지** (웹): 목표(에러율·p95)를 최근 N초(기본 10초, 3~120) 동안 넘으면 테스트를 멈추고 리포트에 이유를 남깁니다.

스크립트는 컴퓨터에 직접 접근할 수 없습니다. 표준 라이브러리는 `string`, `table`, `math`, `utf8`, `coroutine` 을 쓸 수 있고, `os` 는 `clock`, `date`, `difftime`, `getenv`, `time` 만 있습니다. `io` 와 `require` 는 없으니 파일은 `data` 로 읽으세요. `os.getenv` 는 `SGRINDER_` 로 시작하는 변수를 숨깁니다. `init` 과 `run` 바깥의 코드는 스크립트를 읽을 때 2초 안에 끝나야 합니다.

요청 이름을 주지 않으면 `메서드 + 쿼리 뺀 URL`을 씁니다. 이름은 최대 500개까지 따로 집계하고 넘치면 `(other)`로 묶어서, 동적 URL 때문에 메모리가 늘지 않습니다.

## 튜토리얼

**튜토리얼 시작** 버튼은 홈(아직 테스트가 없을 때), 도움말 메뉴, AI 도우미 창에 있습니다. AI 도우미가 실제 화면을 옮겨 다니며 에이전트, 스크립트, 검증, 실행, 실시간 화면, 리포트까지 8단계로 안내합니다. 안내 문구가 내장되어 있어서 Claude API 키가 없어도 됩니다. 키가 있으면 도중에 질문도 할 수 있습니다.

튜토리얼의 요청은 컨트롤러에 내장된 연습용 서버(`/api/practice/products`)로 갑니다. 스크립트에서는 `env.SGRINDER_PRACTICE_URL` 로 주소를 읽고, 값은 에이전트가 자기가 연결한 컨트롤러 주소로 채웁니다. 연습용이라 성능 측정에는 맞지 않습니다. 응답을 일부러 20~79 ms 늦추고, 동시에 100건이 넘으면 429 를 돌려줍니다.

## CI에서 쓰기

`sgrinder run`은 결과를 종료 코드로 알려 주므로, 결과가 나쁘면 파이프라인을 멈출 수 있습니다.

```bash
sgrinder run login.lua -q --max-error-rate 0.5 --max-p95 300ms --min-rps 200 --out report.json
```

| 종료 코드 | 뜻 |
|---|---|
| 0 | 목표를 모두 지킴 |
| 99 | 목표를 못 지켰거나, 요청을 한 건도 보내지 않음 |
| 1 | 테스트를 실행하지 못함 (스크립트 오류, `init` 연속 실패) |

- 목표는 `--max-error-rate`(%), `--max-p95`, `--max-p99`, `--min-rps`입니다. 에러율은 항상 확인하고 기본 한도는 1%입니다. 끄려면 `--max-error-rate 100`을 씁니다.
- `report.json`에 `passed`와 목표별 결과가 들어갑니다.
- 실패한 `check`는 리포트에 나오지만 종료 코드는 바꾸지 않습니다.

## AI 도우미 (Claude)

웹 화면 오른쪽 아래의 **AI 도우미**는 Claude API 로 동작합니다. [설정](http://localhost:7777/settings)에서 Claude API 키를 넣으면 어느 화면에서나 쓸 수 있습니다.

- 테스트·에이전트·스크립트 조회, 실시간 통계와 리포트 해석, 스크립트 작성·검증, 테스트 시작·중지, 용어와 실무 노하우 설명, 초보자 안내.
- 지금 보고 있는 화면과 테스트를 함께 전달하므로 "이 결과 해석해줘" 처럼 물으면 됩니다.
- 사용할 Claude 모델은 설정에서 고릅니다.
- **실제 트래픽을 보내는 작업(스크립트 저장으로 대상 서버 등록, 스크립트 검증, 테스트 시작)은 AI 가 혼자 실행하지 못합니다.** 컨트롤러가 실제 스크립트에서 읽은 대상 서버와 규모를 승인 카드로 보여 주고, 사용자가 "허가받은 서버" 확인을 체크하고 승인해야 실행됩니다.
- API 키는 컨트롤러에만 있습니다. `data/assistant.json` 에 ChaCha20-Poly1305 로 암호화되어 저장되고(암호화 키는 `SGRINDER_SECRET_KEY` 또는 `data/secret.key`), 브라우저로는 끝 4자리만 내려갑니다. Claude 호출도 컨트롤러가 대신 합니다.
- 보고 있는 화면에서 같이 일합니다. "p95 목표를 300ms로 바꿔 줘"라고 하면 입력칸이 눈앞에서 바뀌고 되돌리기 버튼이 남습니다. 어디서 느려졌는지 물으면 그래프의 그 구간에 엔진이 잰 값과 함께 표시합니다. 부하를 쏘거나, 스크립트를 저장하거나, 지우는 버튼은 누르지 못합니다. 어느 버튼인지 짚어 주면 사람이 직접 누릅니다.
- 묻지 않아도 먼저 알립니다. 실행 중 에러 급증, 느려진 구간, TPS 하락, 포화를 찾아 알리고, 리포트에서 다음 테스트를 하나 제안합니다. 정해진 규칙으로 판단하므로 API 키도 비용도 필요 없습니다. 웹 화면을 열어 둔 동안만 알리며, 설정에서 끌 수 있습니다.
- 컨트롤러에는 아직 로그인이 없습니다. 화면에 접속할 수 있는 사람은 저장된 키로 AI 도우미를 쓸 수 있으니 믿을 수 있는 네트워크에서만 여세요.

## 외부 AI 연결 (MCP)

Claude Code, Claude 데스크톱, Cursor 같은 외부 AI 가 `POST /mcp` (Streamable HTTP) 로 sgrinder 를 다룰 수 있습니다. 설정 화면의 **외부 AI 연결 (MCP)** 에서 API 토큰을 발급하면 켜지고, 클라이언트별 설정 문구를 복사할 수 있습니다.

```bash
claude mcp add --transport http sgrinder http://localhost:7777/mcp --header "Authorization: Bearer sgr_..."
```

- AI 도우미와 같은 도구(조회, 스크립트 저장·검증, 테스트 시작·중지, 주변 서버 탐색)를 내보냅니다.
- 부하를 주는 작업은 sgrinder 웹 화면에 승인 카드가 뜨고, 사람이 승인해야 실행됩니다. 45초 안에 승인이 없으면 `approval_id` 를 돌려주고, 클라이언트는 `check_approval` 로 결과를 받습니다(15분 지나면 취소).
- MCP 2026-07-28(상태 없음, `server/discover`)과 2025-03-26 ~ 2025-11-25(`initialize`) 클라이언트를 모두 받습니다. 토큰은 SHA-256 해시로만 `data/mcp.json` 에 저장됩니다.

## 주변 서버 찾기

에이전트 화면의 **주변 서버 찾기**에서, 에이전트가 돌고 있는 컴퓨터나 사설 네트워크 전체(기본: 에이전트 네트워크의 /24)에 어떤 서버가 있는지 찾아 지도로 보여 줍니다. 서버를 고르면 요청이 지나가는 네트워크 층(주소, 포트, 암호화, HTTP, 애플리케이션)과 시작 스크립트가 나옵니다. 웹 포트(80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000)와, 아무에게나 열려 있으면 안 되는 포트 몇 개(Telnet, Docker, MySQL, PostgreSQL, Redis, Elasticsearch, MongoDB)를 초당 50회로 천천히 확인하고, 응답하는 웹 서버의 첫 화면·헬스 체크·OpenAPI 문서를 읽습니다. 클라우드 API 를 쓰지 않아 AWS, GCP, NCP 어디서든 같게 동작합니다.

- 서버에 부하를 주지 않습니다. 열린 웹 포트마다 작은 요청 최대 17개, 컴퓨터 한 대에 초당 최대 10개이고, 데이터베이스 포트에는 아무것도 보내지 않습니다. 어느 서버를 테스트할지는 직접 고릅니다.
- 보안 귀띔은 네트워크로 닿는 데이터베이스나 열린 파일 목록처럼 밖에서 그냥 보이는 것과 막는 방법을 알려 줍니다. 비밀번호를 넣어 보거나 공격을 시도하지 않으며, 보안 점검을 대신하지 않습니다.
- Docker 안의 에이전트는 다른 컨테이너와, `host.docker.internal`(compose 파일에 설정됨)을 통해 Docker 를 돌리는 컴퓨터의 서버를 찾습니다.
- 지도는 에이전트가 있는 컴퓨터의 눈에 보이는 네트워크입니다. 보이는 기기, 벽 뒤에 있는 기기, 확인할 수 없는 주소로 나눠 보여 줍니다. 같은 네트워크라도 다른 컴퓨터에서 보면 다르게 보일 수 있습니다.
- 열린 포트가 없는 기기도 보여 줘서 잊힌 기기를 찾을 수 있습니다. 이를 위해 더 보내는 것은 없습니다. 연결을 거절한 기기와, 그 컴퓨터가 자기 네트워크에서 이미 아는 기기(ARP 표, 하드웨어 주소는 컨트롤러로 보내지 않음)를 알아봅니다.
- 확인한 포트마다 열림, 닫힘(쓰는 프로그램 없음), 들어오지 말라고 함(방화벽이 거절), 대답 없음(대개 말없이 막는 방화벽이지만 자고 있는 기기일 수도 있음)으로 보여 줍니다. 막힌 것은 보여 주기만 하고 뚫으려 하지 않습니다. "확인할 수 없음"은 아무것도 없다는 뜻이 아닙니다.
- 서버가 평소 응답에서 버전을 알려 주면(nginx, Apache, PHP, Tomcat, Elasticsearch, WordPress) 알려진 보안 문제(CVE) 목록과 비교합니다. 실제로 시험해 보지는 않습니다. 해당한다고 나오면 확인해 보라는 뜻입니다. 리눅스 배포판은 버전 번호를 그대로 둔 채 고치기도 하고, 특정 설정에서만 생기는 문제도 있습니다. 해당하는 것이 없다고 해서 안전하다는 뜻은 아닙니다.
- 목록은 프로그램에 들어 있고 컨트롤러 안에서만 비교하므로 주소나 서버 정보가 밖으로 나가지 않습니다. **최신 자료 받기**는 공개 자료(약 11MB)를 storage.googleapis.com 에서 통째로 내려받습니다. 자료는 [OSV.dev](https://osv.dev) 가 제공하는 [Bitnami Vulnerability Database](https://github.com/bitnami/vulndb)(Apache License 2.0, © Broadcom)이고, 2020년 이후 문제를 다룹니다.
- 먼저 어디에서 볼지 고릅니다. 컴퓨터에서 바로 도는 에이전트(`sgrinder start`)는 내 네트워크의 기기를 보고, Docker 안의 에이전트는 다른 컨테이너와 Docker 를 돌리는 컴퓨터를 봅니다.
- **기기가 몇 대인지 세어 보기**는 에이전트가 있는 컴퓨터가 이미 아는 기기(ARP 표)가 몇 대인지만 보여 줍니다. 네트워크에 아무것도 보내지 않고, 주소나 이름도 보여 주지 않습니다. 최근에 신호가 오가지 않은 기기는 빠집니다. Docker 안의 에이전트는 셀 수 없습니다.
- **밖에서 본 모습**은 같은 네트워크가 인터넷에서 어떻게 보이는지 그려 줍니다. 앞에는 공인 IP 하나가 있고 나머지는 주소 변환(NAT) 뒤에 있습니다. 보통 이렇다는 설명이며 밖에서 실제로 시험하지 않습니다. **내 공인 IP 알아보기**를 누를 때만 에이전트가 checkip.amazonaws.com 에 요청을 하나 보내고, 결과는 보여 주기만 하고 저장하지 않습니다.
- 기본으로 꺼져 있고, 켠 뒤에도 탐색할 때마다 대역·포트·속도를 보여 줍니다. 네트워크를 찾을 때는 본인이 관리하거나 허락받은 네트워크인지도 묻습니다. 도서관, 카페, 학교 같은 공공 와이파이에서는 쓰지 마세요.
- 사설 IPv4 대역(10/8, 172.16/12, 192.168/16)에서 /22 보다 좁은 범위만, 컨트롤러와 에이전트가 각각 검사합니다. GET 요청만 보냅니다.
- 에이전트가 부하 테스트 중이면 탐색하지 않습니다. 에이전트를 `--no-discovery` (`SGRINDER_NO_DISCOVERY=true`) 로 띄우면 탐색을 거절합니다.
- Docker 브리지 네트워크 안의 에이전트는 서버의 실제 대역이 보이지 않으니, 서버의 사설 대역(예: `10.0.1.0/24`)을 직접 넣으세요.

## 보안 점검

에이전트는 보통 서버 옆에 있어서, 누군가 그 네트워크에 들어왔을 때 보게 될 것을 볼 수 있습니다. **보안** 화면에서는 에이전트가 서버 한 대를 살펴보고, 확인해 볼 만한 설정과 고치는 방법을 알려 줍니다. 부하테스트와는 따로이며 시작, 결과, 기록이 모두 별도입니다.

- **시작하기:** 서버 주소를 입력하고, 직접 관리하거나 허락받은 서버인지 확인한 뒤 **보안 점검하기**를 누르세요. 최근에 부하테스트한 서버는 한 번에 고를 수 있고, 끝난 테스트에도 그 서버를 채워 주는 **보안 점검하기** 버튼이 있습니다. AI 도우미와 MCP 클라이언트는 결과를 읽을 수만 있고 점검을 시작할 수는 없습니다.
- **세부 설정:** 점검할 에이전트를 고르거나, 한 도메인 뒤의 특정 서버를 보도록 IP 를 지정할 수 있습니다.
- **부하테스트와 겹치지 않음:** 부하테스트 중에는 시작하지 않고, 점검 중에 부하테스트가 시작되면 멈춥니다. 측정 결과는 그대로입니다.

| 항목 | 확인하는 것 |
|---|---|
| 열린 포트 | FTP, Telnet, SMB, SQL Server, Docker, etcd, MySQL, 원격 데스크톱, PostgreSQL, VNC, Redis, Elasticsearch, kubelet, Memcached, RabbitMQ 관리 화면, MongoDB. 포트가 열려 있는지만 봅니다. 공인 주소와 `127.0.0.1` 은 건너뜁니다 |
| 암호화 | HTTPS 로 보내지 않는 HTTP, 만료되었거나 곧 만료되거나 이름이 다르거나 신뢰할 수 없는 인증서, TLS 1.0 과 1.1 허용 여부 |
| 웹 설정 | 빠진 보호 헤더, `HttpOnly` 나 `Secure` 가 없는 쿠키(이름만 저장), 열린 관리용 페이지, 파일 목록, API 문서 |
| 버전 | 서버가 알려 주는 버전을 알려진 보안 문제(CVE) 목록과 비교 |

- 작은 GET 요청 최대 19개, TLS 연결 3개, 포트 접속 시도 16번을 차례로 보냅니다. 비밀번호를 넣어 보거나 공격하지 않습니다.
- 나온 항목은 확인해 볼 이유이지 구멍이라는 증거는 아닙니다. 확인하지 못한 항목은 따로 표시합니다. 아무것도 나오지 않아도 안전하다는 뜻은 아니며, 전문 보안 진단을 대신하지 못합니다.
- `--no-discovery` 로 실행한 에이전트는 점검을 거부합니다.

## 구조

```
crates/engine   부하 생성 엔진 (라이브러리)
  options.rs    테스트 옵션과 검증
  script.rs     vuser별 Lua VM, http/check/sleep/json API
  runner.rs     램프업, 1초 통계 수집, 2단계 종료(graceful → hard)
  stats.rs      샤딩된 HDR 히스토그램 기록기
  target.rs     테스트용 HTTP 서버
crates/controller  컨트롤러(`serve`: 웹 UI, 컨트롤 API)와 에이전트(`agent`)
  server.rs     API, 테스트 배분, 에이전트 히스토그램 병합
  agent.rs      컨트롤러에 접속해 엔진 실행
  protocol.rs   에이전트 ↔ 컨트롤러 메시지
  scripts.rs    리비전이 있는 스크립트 저장소
crates/cli      `sgrinder` 명령
```
