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

## 스크립트 (Lua 5.4)

```lua
options = {
  vusers = 50,          -- 가상 사용자 수
  duration = "30s",     -- 테스트 시간
  ramp_up = "5s",       -- 이 시간 동안 vuser를 고르게 시작
  -- iterations = 100,  -- vuser당 반복 횟수 (선택)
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
| `check(조건, 이름)` | 통과율을 집계하고 조건을 boolean으로 반환 |
| `sleep(초)` | 비동기 대기 (스레드를 막지 않음) |
| `json.encode / json.decode` | JSON 변환. JSON `null`은 `nil`이 된다 |
| `json.null` | 값을 명시적으로 `null`로 보낼 때 |
| `json.array(t)` | 빈 테이블을 `{}` 대신 `[]`로 보낼 때 (`json.array()`는 빈 배열) |
| `url.encode(s)` | 쿼리 값 퍼센트 인코딩 (한글 포함) |
| `vu.id`, `vu.iteration` | vuser 번호, 현재 반복 번호 |

요청 이름을 주지 않으면 `메서드 + 쿼리 뺀 URL`을 씁니다. 이름은 최대 500개까지 따로 집계하고 넘치면 `(other)`로 묶어서, 동적 URL 때문에 메모리가 늘지 않습니다.

## 구조

```
crates/engine   부하 생성 엔진 (라이브러리)
  options.rs    테스트 옵션과 검증
  script.rs     vuser별 Lua VM, http/check/sleep/json API
  runner.rs     램프업, 1초 통계 수집, 2단계 종료(graceful → hard)
  stats.rs      샤딩된 HDR 히스토그램 기록기
  target.rs     테스트용 HTTP 서버
crates/cli      `sgrinder` 명령
```

## 현재 측정치 (4코어 클라우드 VM, 대상 서버도 같은 머신)

| 시나리오 | 결과 |
|---|---|
| 200 vusers, 대기 없음 | 약 46,000~48,000 rps, 에러 0 |
| 10,000 vusers, 1초 대기 | 약 7,500 rps, p99 2.5ms, 메모리 약 840MB |

## 로드맵

1. **M0 (현재)** 단일 머신 엔진, Lua 스크립트, 정확한 통계, 확실한 종료
2. **M1** 컨트롤러와 에이전트 분산 실행 (gRPC 단일 포트, 에이전트가 먼저 접속)
3. **M2** 웹 UI: 스크립트 편집과 검증, 실시간 대시보드, 리포트
4. **M3** 사용자와 권한, 테스트 이력과 비교, 예약 실행
5. **M4** 대상 서버 모니터링, HAR 가져오기, Prometheus 내보내기
