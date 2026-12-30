# sgrinder

[English](../../README.md) | **한국어** | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Português](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**이미 가진 장비로, 믿을 수 있는 숫자를 얻는 분산 HTTP 부하 테스트 도구입니다.**

sgrinder는 Rust로 만든 부하 테스트 도구입니다. 테스트를 Lua로 작성해 명령줄, 터미널 화면(TUI), 또는 여러 에이전트를 쓰는 웹 화면에서 실행하고 결과를 실시간으로 볼 수 있습니다. [nGrinder](https://github.com/naver/ngrinder)에서 영감을 받았습니다.

![웹 화면의 테스트 리포트: 모든 목표 달성, 평균 초당 요청 2,595건, p95 74.2ms](../images/report.png)

터미널이 더 편하다면 `sgrinder tui`를 쓰세요. 브라우저가 필요 없어서 SSH로 접속한 서버에서도 됩니다.

![터미널 화면에서 실행 중인 테스트: 초당 요청, 응답 시간, 실패한 요청, 가상 사용자를 실시간으로 표시](../images/tui.ko.png)

## 왜 sgrinder인가

- **정확합니다.** 자체 테스트에서 sgrinder가 보고한 요청 수와 에러 수는 대상 서버가 직접 센 값과 모두 일치했습니다. 가상 사용자 400명이 쉬지 않고 요청할 때도 지연시간은 서버가 잰 값과 약 0.3ms 차이였습니다.
- **가볍습니다.** 코어 하나로 가상 사용자 100명을 최대 속도로 돌릴 때 메모리를 22MB 썼습니다. 설치하거나 튜닝할 JVM이 없습니다.
- **테스트가 반드시 끝납니다.** 응답 없는 서버나 무한 루프에 빠진 스크립트도 테스트를 붙잡지 못합니다. 컨트롤러와 연결이 끊긴 에이전트는 부하를 멈춥니다.
- **잘못된 테스트는 빨리, 분명하게 실패합니다.** 준비 단계가 계속 실패하면 바로 멈춥니다. 연결 에러, 타임아웃, HTTP 에러, 스크립트 에러를 따로 집계합니다.
- **백분위가 진짜입니다.** 에이전트가 히스토그램 전체를 보내고 컨트롤러가 합칩니다. p95와 p99는 평균의 평균이 아닙니다.

## 다른 도구와 비교

2026-12-26에 4코어 머신 한 대에서 sgrinder와 [Gatling](https://gatling.io)으로 같은 시나리오를 실행했습니다. 두 도구 모두 가상 사용자마다 연결을 하나씩 열었습니다.

| | sgrinder | Gatling |
|---|---|---|
| 사용자 400명일 때 p99 지연시간 (서버가 잰 값 100.01ms) | **100.22 ms** | 101 ms |
| CPU 시간, 사용자 2,000명 60초 | **5.6 s** | 19.3 s |
| 메모리, 사용자 2,000명 | **141 MB** | 244 MB |
| CPU 시간, 사용자 10,000명 60초 | **25 s** | 41 s |
| 메모리, 사용자 10,000명 | 594 MB | **386 MB** |
| 코어 하나의 초당 요청 수 (예열 후) | 75,361 | 76,613 |

코어당 최대 처리량은 동률입니다. 차이가 측정 오차 안에 있습니다. 실제 사용자처럼 요청 사이에 쉬는 테스트에서는 sgrinder가 CPU를 덜 씁니다. 사용자 10,000명일 때 메모리는 Gatling이 적게 씁니다.

이 수치는 `scripts/build-pgo.sh`로 빌드한 sgrinder 커밋 `2d35631` 기준입니다. 0.3.0 다음 버전부터 Linux와 macOS 설치본도 이렇게 빌드합니다. `cargo build --release`로만 빌드하면 최대 처리량이 약 10% 낮습니다. 이전 버전으로 k6, JMeter, Locust와 비교한 결과도 있습니다. [벤치마크 상세와 한계 (영어)](../benchmarks.md)

## 빠른 시작

### 설치하고 시작하기

Linux 또는 macOS:

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell):

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

<http://localhost:7777>에 웹 화면이 열리고, 에이전트 하나가 바로 쓸 수 있게 준비됩니다. 내 컴퓨터에서만 접속됩니다. 설치에 관리자 권한은 필요 없습니다. `sgrinder`를 찾을 수 없다고 나오면 새 터미널을 열거나 설치 프로그램이 알려 준 안내를 따르세요.

부하 테스트가 처음이라면 홈 화면의 **튜토리얼 시작**을 누르세요. 5분쯤이면 첫 테스트를 끝까지 해 볼 수 있고, API 키는 필요 없습니다.

### 다른 컴퓨터의 에이전트 붙이기

컴퓨터 한 대로 부족하면 다른 컴퓨터에도 같은 방법으로 sgrinder를 설치하세요. 주소에는 첫 번째 컴퓨터의 주소를 넣습니다.

```bash
sgrinder start --listen 0.0.0.0:7777                 # 첫 번째 컴퓨터
sgrinder agent --controller http://192.168.0.10:7777 # 나머지 컴퓨터마다
```

그다음 **에이전트** 화면에서 새 에이전트를 승인하세요. 같은 키를 나눠 주면 승인 없이 붙습니다. 방법은 [가이드](../guide.ko.md#다른-서버에서-에이전트만-띄우기)에 있습니다.

컨트롤러에는 아직 로그인이 없습니다. 7777 포트는 믿을 수 있는 네트워크에서만 여세요.

### 명령줄

위와 같이 설치하고 아래 내용을 `first.lua`로 저장합니다.

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

터미널 하나에서 연습용 서버를 띄우고, 다른 터미널에서 가상 사용자 200명으로 1분 동안 테스트합니다.

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

터미널에서 화면을 보며 하고 싶다면 `sgrinder tui`를 실행하세요. 스크립트를 고르고, 실시간 숫자를 보고, 결과까지 읽을 수 있습니다. 연습용 테스트가 들어 있어서 아무것도 작성하지 않고 바로 써 볼 수 있습니다.

소스에서 직접 빌드하려면 [Rust 툴체인](https://rustup.rs)과 C 컴파일러를 준비하고 `cargo build --release`를 실행하세요.

## 테스트 작성

`init`은 가상 사용자마다 한 번, `run`은 테스트가 끝날 때까지 반복 실행됩니다. `check`에 응답을 넘기면 실패한 응답이 샘플로 남습니다.

```lua
options = { vusers = 50, duration = "30s", ramp_up = "5s" }

local users = data.csv("users.csv")          -- columns: id,password

function init(vu)                            -- once per virtual user
  vu.user = users:for_vu(vu)
end

function run(vu)                             -- repeated until the test ends
  local res = http.post(env.BASE_URL .. "/login", json.encode(vu.user), {
    name = "login",
    headers = { ["content-type"] = "application/json" },
  })
  check(res.status == 200, "login ok", res)  -- failed responses are kept as samples
  sleep(1)
end
```

```bash
sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

`--rate 500`을 붙이면 서버가 아무리 느려져도 초당 500번씩 반복을 시작합니다. 자세한 내용은 [스크립트 문서](../guide.ko.md#스크립트-lua-54)에 있습니다.

## 주요 기능

- **웹 화면:** 리비전이 남는 스크립트 편집기, 실시간 차트, 리포트, 예약 실행, 실행 결과 나란히 비교.
- **터미널 화면(TUI):** `sgrinder tui`로 테스트를 준비하고, 실시간으로 지켜보고, 결과까지 읽습니다. 테스트는 지금 쓰는 컴퓨터에서 실행되며, 화면은 한국어와 영어를 지원합니다. [자세한 설명](../guide.ko.md#터미널-화면)
- **합격 기준:** 에러율과 p95 목표를 정하고, 넘으면 테스트를 자동으로 멈춥니다.
- **스크립트 가져오기:** URL, `curl` 명령, HAR 파일로 시작할 수 있습니다.
- **간단한 에이전트:** 에이전트가 컨트롤러로 나가는 연결만 쓰므로, 포트를 열지 않아도 NAT와 방화벽 뒤에서 동작합니다.
- **원하면 AI도:** 내 Claude API 키로 쓰는 AI 도우미와, Claude Code나 Cursor 같은 도구를 위한 MCP 서버가 있습니다. 트래픽을 보내는 작업은 사람이 승인해야 실행됩니다.

## 현재 상태

sgrinder는 아직 초기 버전이니 스테이징 시스템에서 먼저 써 보세요. 아직 없는 기능은 다음과 같습니다.

- HTTP/1.1 이외의 프로토콜 (HTTP/2, gRPC, WebSocket 등)
- 사용자 계정과 권한
- 대상 서버 모니터링
- Prometheus 내보내기

## 더 알아보기

- [가이드](../guide.ko.md): 배포, 설정, 스크립트 문서, AI와 MCP
- [벤치마크 (영어)](../benchmarks.md): 측정 방법, 전체 결과, 다른 도구가 앞선 항목

버그, 틀린 수치, 어색한 번역을 발견하면 어떤 언어로든 [이슈](https://github.com/seongmincho33/sgrinder/issues)를 남겨 주세요.

누구나 개발에 참여할 수 있습니다. [CONTRIBUTING.md](../../CONTRIBUTING.md)(영어)를 봐 주세요. 보안 문제는 [비공개로 신고](../../SECURITY.md)해 주세요.

직접 소유하거나 테스트 허가를 받은 시스템에만 사용하세요.

## 라이선스

[Apache License 2.0](../../LICENSE)
