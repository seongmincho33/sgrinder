# sgrinder

빠르고 믿을 수 있는 분산 부하 테스트 도구입니다. nGrinder처럼 웹에서 스크립트를 작성하고 여러 에이전트로 부하를 주는 도구를 목표로 하며, 지금은 **M0 단계: 단일 머신 CLI 엔진**입니다.

## 설계 원칙

- **테스트는 반드시 끝난다.** 시간이 다 되면 새 반복을 멈추고, 진행 중인 요청은 `graceful_stop` 동안만 기다린 뒤 강제로 끊습니다. 응답 없는 서버나 무한 루프 스크립트도 테스트를 붙잡지 못합니다.
- **잘못된 테스트는 빨리 끝낸다.** `init`이 연달아 실패하면(성공한 vuser 없이 처음 5명이 모두 실패하거나, 전원이 실패하면) 테스트를 `init_failed`로 끝내고 종료 코드 1을 돌려준다. 로그인 비밀번호가 틀린 채로 몇 분 동안 0건짜리 테스트를 돌리지 않는다.
- **에러는 숨기지 않고 분류한다.** 연결 실패, 타임아웃, HTTP 4xx/5xx, 스크립트 에러를 따로 집계하고, 새 스크립트 에러는 실행 중 바로 보여줍니다. 어떤 에러도 프로세스를 죽이지 않습니다.
- **통계는 정확하게.** 요청별 HDR 히스토그램을 병합해서 p50/p90/p95/p99를 계산합니다. 백분위의 평균을 내지 않습니다.
- **설치와 설정이 단순하다.** 단일 바이너리, 설정 파일 없음.

## 빠른 시작

```bash
cargo build --release

# 테스트용 대상 서버 (쿼리: delay_ms, status, size)
./target/release/sgrinder target --listen 127.0.0.1:8080

# 다른 터미널에서
./target/release/sgrinder check examples/basic.lua
./target/release/sgrinder run examples/basic.lua
./target/release/sgrinder run examples/basic.lua -u 200 -d 1m --ramp-up 10s --out report.json
```

`--out`으로 저장한 JSON에는 요약과 1초 단위 타임라인이 모두 들어 있습니다.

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

## AI 도우미 (Claude)

웹 화면 오른쪽 아래의 **AI 도우미**는 Claude API 로 동작합니다. [설정](http://localhost:7777/settings)에서 Claude API 키를 넣으면 어느 화면에서나 쓸 수 있습니다.

- 테스트·에이전트·스크립트 조회, 실시간 통계와 리포트 해석, 스크립트 작성·검증, 테스트 시작·중지, 용어와 실무 노하우 설명, 초보자 안내.
- 지금 보고 있는 화면과 테스트를 함께 전달하므로 "이 결과 해석해줘" 처럼 물으면 됩니다.
- 기본 모델은 Claude Sonnet 5.5, 설정에서 다른 모델(Sonnet 5.6, Opus 5.6·5.5, Haiku 5.5, Fable 5.2)을 고르거나 Claude 모델 ID 를 직접 입력할 수 있습니다.
- **실제 트래픽을 보내는 작업(스크립트 저장으로 대상 서버 등록, 스크립트 검증, 테스트 시작)은 AI 가 혼자 실행하지 못합니다.** 컨트롤러가 실제 스크립트에서 읽은 대상 서버와 규모를 승인 카드로 보여 주고, 사용자가 "허가받은 서버" 확인을 체크하고 승인해야 실행됩니다.
- API 키는 컨트롤러에만 있습니다. `data/assistant.json` 에 ChaCha20-Poly1305 로 암호화되어 저장되고(암호화 키는 `SGRINDER_SECRET_KEY` 또는 `data/secret.key`), 브라우저로는 끝 4자리만 내려갑니다. Claude 호출도 컨트롤러가 대신 합니다.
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

에이전트 화면의 **주변 서버 찾기**에서, 에이전트가 자기 사설 네트워크(기본: 에이전트 네트워크의 /24)의 웹 포트(80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000)를 초당 50회로 천천히 확인하고, 응답하는 서버의 첫 화면·헬스 체크·OpenAPI 문서를 읽어 테스트 대상과 시작 스크립트를 추천합니다. 클라우드 API 를 쓰지 않아 AWS, GCP, NCP 어디서든 같게 동작합니다.

- 기본으로 꺼져 있고, 켠 뒤에도 탐색할 때마다 대역·포트·속도를 보여 주고 확인받습니다.
- 사설 IPv4 대역(10/8, 172.16/12, 192.168/16)에서 /22 보다 좁은 범위만, 컨트롤러와 에이전트가 각각 검사합니다. GET 요청만 보냅니다.
- 에이전트가 부하 테스트 중이면 탐색하지 않습니다. 에이전트를 `--no-discovery` (`SGRINDER_NO_DISCOVERY=true`) 로 띄우면 탐색을 거절합니다.
- Docker 브리지 네트워크 안의 에이전트는 서버의 실제 대역이 보이지 않으니, 서버의 사설 대역(예: `10.0.1.0/24`)을 직접 넣으세요.

### 다른 서버에서 에이전트만 띄우기

대상 서버 가까이에 있는 머신에서:

```bash
# 이미지를 옮기거나 (컨트롤러 쪽에서)
docker save sgrinder:local | ssh load-01 docker load
# 그 머신에서 저장소를 받아 --build 로 직접 빌드해도 됩니다
SGRINDER_CONTROLLER=http://controller.example:7777 SGRINDER_REGION=seoul \
  docker compose -f compose.agent.yml up -d --scale agent=4
```

`SGRINDER_AGENT_NAME` 으로 화면에 보일 이름을 정할 수 있습니다(기본: 컨테이너 호스트 이름). 리전을 붙여 두면 새 테스트 화면에서 리전으로 에이전트를 고를 수 있습니다. 컨트롤러에 `SGRINDER_REQUIRE_APPROVAL=true` 를 주면 새 에이전트는 에이전트 화면에서 승인해야 일을 받습니다.

### 바이너리로 직접

```bash
sgrinder serve --listen 0.0.0.0:7777 --web-dir web/dist --data-dir ./data
sgrinder agent --controller http://127.0.0.1:7777 --region seoul
```

| 환경 변수 | 명령 | 뜻 |
|---|---|---|
| `SGRINDER_LISTEN` | serve | 들을 주소 (기본 `127.0.0.1:7777`, 이미지는 `0.0.0.0:7777`) |
| `SGRINDER_WEB_DIR` | serve | 빌드된 웹 UI 폴더. 없으면 API 만 |
| `SGRINDER_DATA_DIR` | serve | 스크립트와 끝난 테스트 저장 위치. 없으면 메모리에만 |
| `SGRINDER_REQUIRE_APPROVAL` | serve | 새 에이전트 승인 필요 |
| `SGRINDER_CONTROLLER` | agent | 컨트롤러 주소 |
| `SGRINDER_REGION` / `SGRINDER_AGENT_NAME` | agent | 리전, 이름 |

### 컨트롤러가 아직 안 하는 것

웹 화면의 설정 중 아래는 받기만 하고 아직 반영하지 않습니다: 대상 호스트 IP 고정, `param`, MTTFB(0 으로 표시), 대상 서버 모니터링, 에이전트 자동 업데이트. 단계 램프업은 엔진이 선형 램프업만 지원해서 "모든 vuser 가 뜰 때까지 걸리는 시간"으로 바꿔 씁니다. 테스트 기록은 끝난 뒤 `data/tests/*.json` 에 저장되며, 실행 중에 컨트롤러가 재시작되면 그 테스트는 실패로 남습니다.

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
| 응답 | `status`(실패 시 0), `ok`, `body`, `headers`, `size`, `duration_ms`, `error` |
| `check(조건, 이름, res)` | 통과율을 집계하고 조건을 boolean으로 반환. `res` 를 주면 실패할 때 그 요청·응답을 실패 샘플로 남김 |
| `sleep(초)` | 비동기 대기 (스레드를 막지 않음) |
| `json.encode / json.decode` | JSON 변환. JSON `null`은 `nil`이 된다 |
| `json.null` | 값을 명시적으로 `null`로 보낼 때 |
| `json.array(t)` | 빈 테이블을 `{}` 대신 `[]`로 보낼 때 (`json.array()`는 빈 배열) |
| `url.encode(s)` | 쿼리 값 퍼센트 인코딩 (한글 포함) |
| `vu.id`, `vu.iteration` | vuser 번호, 현재 반복 번호 |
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
- **자동 중지** (웹): 목표(에러율·p95)를 최근 N초(기본 10초, 3~120) 동안 넘으면 테스트를 멈추고 리포트에 이유를 남깁니다.

요청 이름을 주지 않으면 `메서드 + 쿼리 뺀 URL`을 씁니다. 이름은 최대 500개까지 따로 집계하고 넘치면 `(other)`로 묶어서, 동적 URL 때문에 메모리가 늘지 않습니다.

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

## 현재 측정치 (4코어 클라우드 VM, 대상 서버도 같은 머신)

| 시나리오 | 결과 |
|---|---|
| 200 vusers, 대기 없음 | 약 46,000~48,000 rps, 에러 0 |
| 100 vusers, 대기 없음, 부하 발생기 1코어로 제한 | 약 37,700 rps, p99 4.5ms, 메모리 약 30MB |
| 10,000 vusers, 1초 대기, 부하 발생기 2코어 | 약 9,800 rps, p99 14ms, 메모리 약 740MB |

같은 조건에서 대상 서버가 직접 센 요청 수, 에러 수와 sgrinder 보고값이 정확히 같았고, 지연시간은 서버가 잰 값보다 약 0.25ms(네트워크·파싱 시간) 컸습니다.

## 로드맵

1. **M0** 단일 머신 엔진, Lua 스크립트, 정확한 통계, 확실한 종료
2. **M1 (진행 중)** 컨트롤러와 에이전트 분산 실행. 최소 버전이 있음: 단일 포트, 에이전트가 먼저 접속(WebSocket), Docker Compose
3. **M2** 웹 UI: 스크립트 편집과 검증, 실시간 대시보드, 리포트
4. **M3** 사용자와 권한, 테스트 이력과 비교, 예약 실행
5. **M4** 대상 서버 모니터링, HAR 가져오기, Prometheus 내보내기
