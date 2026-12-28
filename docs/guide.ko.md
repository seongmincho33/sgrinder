# sgrinder 가이드

[English](guide.md) | **한국어**

[README](readme/README.ko.md)에 다 담지 못한 설정, 스크립트, AI 연결의 상세 설명입니다. 성능과 정확도 측정은 [benchmarks.md](benchmarks.md)(영어)에 있습니다.

## 설계 원칙

- **테스트는 반드시 끝난다.** 시간이 다 되면 새 반복을 멈추고, 진행 중인 요청은 `graceful_stop` 동안만 기다린 뒤 강제로 끊습니다. `graceful_stop` 이상 기다리다 끊긴 요청은 에러(`no response`)로 세고, 기다린 시간을 응답 시간으로 셉니다. 그보다 짧게 기다린 요청은 서버 문제라고 볼 수 없어서 미완료로 따로 알려 줍니다. 응답 없는 서버나 무한 루프 스크립트도 테스트를 붙잡지 못합니다.
- **잘못된 테스트는 빨리 끝낸다.** `init`이 연달아 실패하면(성공한 vuser 없이 처음 5명이 모두 실패하거나, 전원이 실패하면) 테스트를 `init_failed`로 끝내고 종료 코드 1을 돌려줍니다. 로그인 비밀번호가 틀린 채로 몇 분 동안 0건짜리 테스트를 돌리지 않습니다.
- **에러는 숨기지 않고 분류한다.** 연결 실패, 타임아웃, HTTP 4xx/5xx, 스크립트 에러를 따로 집계하고, 새 스크립트 에러는 실행 중 바로 보여줍니다. 어떤 에러도 프로세스를 죽이지 않습니다.
- **통계는 정확하게.** 요청별 HDR 히스토그램을 병합해서 p50/p90/p95/p99를 계산합니다. 백분위의 평균을 내지 않습니다.
- **설치와 설정이 단순하다.** 단일 바이너리, 설정 파일 없음.

## 컨트롤러와 에이전트

nGrinder 와 같은 배치입니다. **컨트롤러** 한 대(웹 UI, 스크립트 저장소, 결과 집계)와 부하를 만드는 **에이전트** 여러 대. 명령 하나로 내 컴퓨터에서 컨트롤러, 웹 화면, 에이전트 하나를 함께 켜고 브라우저를 엽니다.

```bash
sgrinder start
```

스크립트와 결과는 홈 폴더의 `.sgrinder` 에 저장됩니다(`--data-dir` 로 바꿀 수 있습니다). `--listen 0.0.0.0:7777` 을 주지 않으면 내 컴퓨터에서만 접속됩니다. 이 옵션을 주면 다른 컴퓨터의 에이전트도 붙을 수 있습니다.

- 에이전트는 컨트롤러의 7777 포트로 **나가는 연결 하나(WebSocket)**만 엽니다. 에이전트 쪽에 열어 둘 포트가 없어서 방화벽·NAT 뒤에 둬도 됩니다.
- 에이전트들의 1초 구간 HDR 히스토그램을 컨트롤러가 그대로 합칩니다. 에이전트가 몇 대든 p95/p99 가 정확합니다.
- 컨트롤러와 연결이 끊긴 에이전트는 테스트를 바로 멈춥니다. 감시 없이 부하가 계속 나가는 일이 없습니다.

릴리스 묶음에는 웹 화면이 들어 있습니다. 소스에서 빌드했다면 `cd web && npm ci && VITE_API=http npm run build` 로 웹 화면을 한 번 빌드하고 `--web-dir web/dist` 를 붙이세요.

### 다른 서버에서 에이전트만 띄우기

컨트롤러를 `--listen 0.0.0.0:7777` 로 켭니다. 대상 서버 가까이에 있는 머신에 [sgrinder 를 설치하고](readme/README.ko.md#설치하고-시작하기) 에이전트를 띄웁니다.

```bash
sgrinder agent --controller http://controller.example:7777 --region seoul
```

`--name` 이나 `SGRINDER_AGENT_NAME` 으로 화면에 보일 이름을 정할 수 있습니다(기본: 호스트 이름). 리전을 붙여 두면 새 테스트 화면에서 리전으로 에이전트를 고를 수 있습니다. 로그아웃한 뒤에도 계속 켜 두려면 systemd 같은 서비스 관리자로 실행하세요.

에이전트는 스크립트와 비밀값을 받으므로, 컨트롤러는 믿을 수 있는 에이전트에만 일을 줍니다. 컨트롤러의 **에이전트 키**를 보여 주거나, 에이전트 화면에서 승인하면 됩니다. `sgrinder start` 의 에이전트는 키를 알아서 받습니다. 다른 컴퓨터의 에이전트는 띄운 뒤 하나씩 승인하거나, 양쪽에 같은 키를 주세요.

```bash
openssl rand -hex 32     # sgrinder 를 켜기 전에 두 컴퓨터에 똑같이 넣습니다
# export SGRINDER_AGENT_KEY=...
```

`sgrinder serve` 에 `SGRINDER_REQUIRE_APPROVAL=true` 를 주면 키가 있어도 모든 새 에이전트가 승인을 기다립니다. 키는 모르는 에이전트를 막을 뿐 로그인이 아닙니다. 웹 화면을 열 수 있는 사람은 에이전트도 승인할 수 있으니, 포트는 믿을 수 있는 네트워크에만 여세요.

한 Linux 서버의 에이전트들은 서버의 나가는 포트를 나눠 씁니다. 대상 주소 하나에 동시에 약 28,000개 연결이 기본 한도입니다. 더 필요하면 `sudo sysctl -w net.ipv4.ip_local_port_range="1024 65535"`로 넓히세요.

### 따로 띄우기

```bash
sgrinder serve --listen 0.0.0.0:7777 --data-dir ./data
sgrinder agent --controller http://127.0.0.1:7777 --region seoul --key-file ./data/agent.key
```

| 환경 변수 | 명령 | 뜻 |
|---|---|---|
| `SGRINDER_LISTEN` | start, serve | 들을 주소 (기본 `127.0.0.1:7777`) |
| `SGRINDER_WEB_DIR` | start, serve | 빌드된 웹 UI 폴더. 기본은 프로그램 옆의 `web` 폴더. 둘 다 없으면 API 만 |
| `SGRINDER_DATA_DIR` | start, serve | 스크립트와 끝난 테스트 저장 위치. 없으면 메모리에만 |
| `SGRINDER_AGENT_KEY` | start, serve, agent | 승인 없이 에이전트를 붙이는 키. 없으면 컨트롤러가 데이터 폴더의 `agent.key` 에 만듦 |
| `SGRINDER_AGENT_KEY_FILE` | serve, agent | 키를 두거나 읽을 다른 파일 |
| `SGRINDER_REQUIRE_APPROVAL` | serve | 키가 있어도 새 에이전트 승인 필요 |
| `SGRINDER_ALLOWED_HOSTS` | start, serve | 웹 화면을 열 때 쓸 수 있는 호스트 이름(쉼표로 구분). 같은 컴퓨터의 리버스 프록시 뒤에 둘 때 필요 |
| `SGRINDER_SECRET_KEY` | serve | 저장된 Claude API 키를 암호화하는 키. 없으면 `data/secret.key` 를 만듦 |
| `SGRINDER_CONTROLLER` | agent | 컨트롤러 주소 |
| `SGRINDER_REGION` / `SGRINDER_AGENT_NAME` | agent | 리전, 이름 |
| `SGRINDER_NO_DISCOVERY` | agent | 주변 서버 찾기 거절 |

### Docker 에서 옮기기

0.3.0 까지는 Docker 로도 실행할 수 있었습니다. 스크립트, 결과, 설정을 옮기려면 sgrinder 를 설치하고 컨트롤러 컨테이너의 데이터 폴더를 복사하세요. 홈 폴더에 `.sgrinder` 가 이미 있으면 먼저 이름을 바꿔 두세요. 이름이 같은 파일은 덮어씁니다.

```bash
docker ps -a                                     # 컨트롤러 이름 확인. 보통 sgrinder-controller-1
docker stop $(docker ps -q --filter label=com.docker.compose.project=sgrinder)
docker cp sgrinder-controller-1:/data/. ~/.sgrinder
sgrinder start
```

- Docker 볼륨은 그대로 남으므로 되돌아갈 수 있습니다. 더 필요 없을 때만 지우세요.
- `SGRINDER_SECRET_KEY` 를 정해 두었다면 `sgrinder start` 에도 같은 값을 주세요. 없으면 저장된 비밀값을 읽을 수 없습니다.
- `target`, `controller`, `host.docker.internal` 이라는 이름은 Docker 안에서만 통합니다. 스크립트에 있으면 `127.0.0.1` 로 바꾸세요. compose 파일이 정해 주던 `BASE_URL`, `TARGET_URL` 을 읽는 스크립트라면 **설정 > 환경 변수·비밀값**에 추가하거나 에이전트를 켤 때 정해 주세요.

### 컨트롤러가 아직 안 하는 것

대상 서버는 모니터링하지 않고, 에이전트를 자동으로 업데이트하지도 않습니다. 대상 서버는 쓰고 있는 모니터링 도구로 함께 보고, 컨트롤러를 올릴 때는 에이전트도 업데이트해서 다시 띄우세요. 프로토콜 버전이 다른 에이전트는 연결을 거절합니다. 옛 에이전트가 IP 고정 같은 설정을 무시하면 엉뚱한 서버로 부하가 갈 수 있기 때문입니다.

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

## 느려진 원인 찾기

리포트의 **응답 시간 분석**은 두 가지를 알려 줍니다.

- **어디서 시간이 걸렸나.** 요청을 DNS 조회, TCP 연결, TLS 암호화 준비, 서버 응답(요청을 보내고 응답 헤더가 올 때까지. 오가는 시간과 큰 요청을 올리는 시간도 포함), 본문 받기로 나눕니다. 가장 느린 1%를 평균과 나란히 보여 주고, 어느 단계 때문에 느렸는지 짚어 줍니다. `sgrinder run` 도 단계별 시간을 출력합니다.
- **느린 요청이 언제 몰렸나.** 테스트 시간에 따른 응답 시간 히트맵입니다. 평균에 가려진 느린 요청이 드러납니다.

숫자를 읽는 법:

- 대부분의 요청은 연결을 다시 쓰기 때문에 DNS, TCP, TLS 단계가 없습니다. 이 단계의 줄은 연결을 새로 맺은 요청만 계산하고, 몇 개였는지 함께 보여 줍니다.
- 실패하거나 시간이 초과된 요청은 멈춰 있던 단계에 시간이 더해집니다. 리다이렉트는 요청의 일부로 보고 단계별 시간을 합칩니다.
- 프록시를 거친 요청은 나누지 못합니다. 몇 개가 빠졌는지 리포트에 나옵니다.

## 튜토리얼

**튜토리얼 시작** 버튼은 홈(아직 테스트가 없을 때), 도움말 메뉴, AI 도우미 창에 있습니다. AI 도우미가 실제 화면을 옮겨 다니며 에이전트, 스크립트, 검증, 실행, 실시간 화면, 리포트까지 8단계로 안내합니다. 안내 문구가 내장되어 있어서 Claude API 키가 없어도 됩니다. 키가 있으면 도중에 질문도 할 수 있습니다.

튜토리얼의 요청은 컨트롤러에 내장된 연습용 서버(`/api/practice/products`)로 갑니다. 스크립트에서는 `env.SGRINDER_PRACTICE_URL` 로 주소를 읽고, 값은 에이전트가 자기가 연결한 컨트롤러 주소로 채웁니다. 연습용이라 성능 측정에는 맞지 않습니다. 응답을 일부러 20~79 ms 늦추고, 동시에 100건이 넘으면 429 를 돌려줍니다.

## 터미널 화면

`sgrinder tui`는 이 컴퓨터에서 테스트를 돌리면서 터미널에 화면으로 보여 줍니다. 컨트롤러, 에이전트, 브라우저가 필요 없어서 SSH로 접속한 서버에서도 쓸 수 있습니다.

```bash
sgrinder tui                                                  # 이 폴더의 .lua 파일에서 고르기
sgrinder tui login.lua -e BASE_URL=https://staging.example.com # 이 스크립트로 시작
```

1. **준비:** 스크립트를 고르고 설정을 바꿉니다. 처음 값은 스크립트의 `options`에서 오고, 스크립트가 읽는 `env.이름`마다 입력 칸이 생깁니다. 파일은 바뀌지 않습니다. "연습하기"는 sgrinder가 이 컴퓨터에 띄운 작은 서버에 테스트합니다.
2. **실행:** 초당 요청 수, 응답 시간, 실패한 요청, 가상 사용자 수가 1초마다 바뀝니다. `s`를 누르면 멈춥니다.
3. **결과:** 요약과 목표, 요청별 표, 시간이 걸린 곳, 오류를 봅니다. `w`는 `sgrinder run --out`과 같은 JSON을 저장하고, `r`은 다시 실행합니다.

`l`은 한국어와 영어를 바꾸고, `?`는 도움말, `q`는 끝내기입니다. 처음 언어는 `LC_ALL`, `LC_MESSAGES`, `LANG`을 따르며 `--lang en|ko`로 정할 수도 있습니다.

**AI 도우미:** `a`를 누르면 열립니다. 내 Claude API 키로 결과를 설명하고, 설정을 채우고, 스크립트를 써 줍니다. 쓴 만큼 Anthropic에서 요금이 나옵니다.

- AI에게는 테스트를 시작하는 기능이 없습니다. 설정을 확인하고 직접 Enter를 눌러야 시작합니다.
- 스크립트는 내용과 대상 서버를 먼저 보여 주고, 동의해야 저장합니다. 원래 있던 파일을 바꿀 때는 이전 내용을 옆에 `.lua.bak`으로 남깁니다. 설정을 바꾼 것은 `Ctrl+Z`로 되돌립니다.
- 키는 암호화해서 `~/.sgrinder`(또는 `--data-dir`)에 저장하고 웹 화면과 같이 쓰므로 한 번만 넣으면 됩니다. 이미 켜져 있는 웹 화면은 다시 켜야 새 키를 압니다.
- 질문, 스크립트 이름, 설정, 결과가 Anthropic으로 가고, 스크립트 내용은 AI가 읽을 때 갑니다. `env.이름`에 넣은 값은 평범한 웹 주소만 보냅니다.
- 테스트가 도는 동안에는 꺼져 있고, 시작하기 전에 연결도 끊으므로 측정에 영향을 주지 않습니다.

화면은 별도 스레드에서 1초에 한 번 그리고, 엔진은 화면을 기다리지 않습니다. 직접 재 보니 1초에 CPU를 약 0.4 ms 썼습니다. 스크립트나 CI에서는 `sgrinder run`을 쓰세요.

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

테스트할 서버의 주소를 모를 때 에이전트가 대신 찾아 줍니다. 에이전트 화면의 **주변 서버 찾기**에서 에이전트가 돌고 있는 컴퓨터나 사설 네트워크 전체를 살펴보고, 찾은 HTTP 서버를 목록으로 보여 줍니다. 서버마다 시작 스크립트가 있어 한 번 눌러 테스트로 만들 수 있습니다. 웹 포트(80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000)를 초당 50회로 천천히 확인하고, 응답하는 서버의 첫 화면·헬스 체크·OpenAPI 문서를 읽습니다. 클라우드 API 를 쓰지 않아 AWS, GCP, NCP 어디서든 같게 동작합니다.

- 서버에 부하를 주지 않습니다. 열린 웹 포트마다 작은 요청 최대 16개, 컴퓨터 한 대에 초당 최대 10개입니다. 데이터베이스 포트를 직접 추가하면 열려 있는지만 봅니다. 어느 서버를 테스트할지는 직접 고릅니다.
- 기본으로 꺼져 있고, 켠 뒤에도 탐색할 때마다 대역·포트·속도를 보여 줍니다. 네트워크를 찾을 때는 본인이 관리하거나 허락받은 네트워크인지도 묻습니다. 도서관, 카페, 학교 같은 공공 와이파이에서는 쓰지 마세요.
- 사설 IPv4 대역(10/8, 172.16/12, 192.168/16)에서 /22 보다 좁은 범위만 됩니다. 기본은 에이전트 네트워크의 /24 이고, 컨트롤러와 에이전트가 각각 검사합니다. GET 요청만 보냅니다.
- 에이전트가 부하 테스트 중이면 탐색하지 않습니다. 에이전트를 `--no-discovery` (`SGRINDER_NO_DISCOVERY=true`) 로 띄우면 탐색을 거절합니다.
- 컨테이너 안의 에이전트는 서버의 실제 대역이 보이지 않으니, 서버의 사설 대역(예: `10.0.1.0/24`)을 직접 넣으세요.

## 구조

```
crates/engine   부하 생성 엔진 (라이브러리)
  options.rs    테스트 옵션과 검증
  script.rs     vuser별 Lua VM, http/check/sleep/json API
  runner.rs     램프업, 1초 통계 수집, 2단계 종료(graceful → hard)
  stats.rs      샤딩된 HDR 히스토그램 기록기
  phases.rs     요청 시간을 단계별로 나누기 (DNS, TCP, TLS, 대기, 수신)
  target.rs     테스트용 HTTP 서버
crates/controller  컨트롤러(`serve`: 웹 UI, 컨트롤 API)와 에이전트(`agent`)
  server.rs     API, 테스트 배분, 에이전트 히스토그램 병합
  agent.rs      컨트롤러에 접속해 엔진 실행
  protocol.rs   에이전트 ↔ 컨트롤러 메시지
  scripts.rs    리비전이 있는 스크립트 저장소
crates/cli      `sgrinder` 명령
  tui/          터미널 화면 (`tui`), 문구는 tui/locales
```
