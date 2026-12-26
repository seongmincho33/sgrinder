# sgrinder web

부하 테스트를 만들고, 시작하고, 멈추고, 실시간으로 지켜보고, 끝난 뒤 리포트를 보는 웹 화면입니다.

- Vite + React 19 + TypeScript
- 폴더 구조: [Feature-Sliced Design](https://feature-sliced.design) (`npm run lint:fsd` 로 규칙 검사)
- 실시간 차트: [uPlot](https://github.com/leeoniya/uPlot) (캔버스, 수만 점도 가벼움)
- 스크립트 편집기: CodeMirror 6 + Lua 문법 강조 (처음 열 때만 내려받음)
- 서버 상태: TanStack Query, 실시간 스트림: WebSocket

## 실행

```bash
cd web
npm install
npm run dev          # 브라우저 안의 목업 엔진으로 실행 (서버 불필요)
npm run dev:engine   # 실제 엔진 컨트롤 API(기본 127.0.0.1:7777)에 붙음
```

`SGRINDER_ENGINE=http://host:port npm run dev:engine` 으로 엔진 주소를 바꿀 수 있습니다.

| 명령 | 설명 |
|---|---|
| `npm test` | 단위 테스트 (Vitest) |
| `npm run lint` | oxlint |
| `npm run lint:fsd` | FSD 레이어/슬라이스 규칙 검사 (Steiger) |
| `npm run build` | 타입 검사 후 프로덕션 빌드 (`dist/`) |

## 화면

| 경로 | 내용 |
|---|---|
| `/` 테스트 목록 | 검색, 태그 필터, 전체/실행 중/예약 필터, 선택 삭제, 실행 중 중지·예약 취소, 페이지 나누기. 열: 상태, 이름·태그, 스크립트, 시작(예약) 시각, 종료 조건, vuser(에이전트×vuser), TPS, Peak TPS, MTT, 에러율, p95 |
| `/tests/new` 새 테스트 | 이름·태그·설명, 에이전트 수(지금 쓸 수 있는 대수 표시)·리전·에이전트당 vuser, 스크립트·리비전·리소스, 대상 호스트(도메인=IP), 시간 또는 반복 횟수, 단계 램프업(처음 vuser, 증가량, 첫 대기, 간격)과 예상 그래프, 고급(샘플링 간격, 무시할 샘플, 순차 시작, 에러가 많아도 계속, param, 타임아웃, graceful stop, TLS 검증 생략), 스크립트 검증, 기본은 "저장"(준비됨) 후 테스트 화면에서 실행·예약, 보조 버튼 "저장하고 바로 실행" (nGrinder Save / Save & Start) |
| `/tests/:id` 실시간 | 화면 위에 고정되는 실행 바(경과·남은 시간, vuser, TPS, p95, 에러율, 빨간 중지 버튼)와 목표 판정, 그리고 vuser, TPS·Peak TPS, MTT·MTTFB·p95, 성공·에러, 진행률. 요청별 표(최근 구간/누적), 7개 차트, 요청별 차트, 에이전트·대상 서버 상태와 차트, 진행 로그, 중지 |
| `/tests/:id` 리포트 | 목표(SLO) 대비 통과/주의/실패 판정, 핵심 숫자 4개, 요약·요청별·응답 코드·에러·서버 모니터링 보기 전환. 요약(vuser, 평균·Peak TPS, MTT·표준편차, MTTFB, 실행·성공·에러, 백분위, 실행 시간), 차트, 요청별 차트와 통계표, 상태 코드, 에러 종류, check, 스크립트 에러, 에이전트·대상 서버 모니터링(CPU, 메모리, 네트워크, 사용자 지표), 코멘트, 설정, 로그. JSON/CSV/로그/인쇄 내보내기, 복제 |
| `/compare?ids=a,b` 실행 비교 | 끝난 실행 2~4개의 핵심 수치(첫 실행 대비 변화와 좋아짐/나빠짐, ±5% 는 비슷), TPS·p95 겹친 차트, 설정 차이. 부하 설정이 다르면 경고. 목록에서 골라 "비교" |
| `/scripts` 스크립트 | 폴더 이동, 새 스크립트(URL 하나, curl 붙여넣기, HAR 파일: 호스트 고르기·정적 파일 빼기·생각 시간 유지, 주소는 `env.BASE_URL` 로), 폴더 만들기, 리소스 올리기, 선택 삭제 |
| `/scripts/edit` 편집 | Lua 편집기, 커밋 메시지와 저장(리비전 증가), 리비전 보기·되돌리기, 검증(vuser 1명으로 한 번 실행한 로그), 이 스크립트로 테스트 |
| `/agents` 에이전트 | 상태, IP·포트, 리전, 버전(업데이트 필요 표시), CPU·메모리·네트워크, 실행 중인 테스트, 승인, 중지, 새로고침 간격 |
| `/settings` 설정 | 스크립트 변수·비밀값(`env.NAME`), Claude API 키(확인 후 컨트롤러에 암호화 저장, 끝 4자리만 표시)·모델(Sonnet 5.5 기본, 목록에서 고르거나 모델 ID 직접 입력), AI 도우미 안전 장치 설명 |
| 모든 화면 | 오른쪽 아래 AI 도우미: 현재 화면·테스트를 함께 보내는 채팅, 화면별 추천 질문, 도구 실행 표시, 트래픽을 보내는 작업의 승인 카드(대상 서버, 규모, 허가 확인 체크), 화면의 입력칸 바꾸기와 되돌리기, 화면 요소와 차트 구간 짚기 |
| 모든 화면 (튜토리얼) | `/?tutorial=1` 로 시작하는 8단계 안내 카드(`features/tutorial`). 단계에 맞는 화면으로 옮기고, `data-ui` 이름이 붙은 요소에 테두리를 두르고, 사용자가 직접 누른 결과를 보고 설명을 바꿈. 진행 상태는 localStorage `sgrinder.tutorial.v1`. API 키 불필요 |
| `/agents/:id` | 에이전트 정보와 최근 5분 CPU·메모리·네트워크 차트 |

차트는 서로 커서를 공유하고, 드래그로 확대, 더블클릭으로 전체 보기입니다. 타임라인 차트에는 표 보기가 있고, 축은 차트마다 하나뿐입니다.

## nGrinder 대응표

nGrinder 프론트(`ngrinder-frontend/src/js/components`)의 perftest, script, agent 화면 항목과 비교했습니다.

| nGrinder | sgrinder | |
|---|---|---|
| 목록: 상태, 이름, 스크립트, 시작 시각, 종료 조건, TPS, MTT, 에러율, vuser, 담당자 | 담당자만 빼고 전부, Peak TPS·p95 추가 | ✅ (담당자는 사용자 기능과 함께) |
| 목록: 검색, 태그, 실행 중/예약 필터, 선택 삭제, 중지 | 전부 | ✅ |
| 목록: 행마다 작은 TPS 차트 | 없음 | ⏳ |
| 설정: 에이전트 수, 리전, 에이전트당 vuser, 전체 vuser | 전부 | ✅ |
| 설정: 프로세스 수, 스레드 수 | 에이전트당 vuser 하나로 합침 (비동기 vuser 라 나눌 이유 없음) | 🔁 |
| 설정: 스크립트, 리비전, 스크립트 리소스 | 전부 | ✅ |
| 설정: 대상 호스트 (도메인, IP) | 도메인을 IP로 고정. 대상 서버 모니터링은 아직 없음 | ✅ |
| 설정: 시간(HH:MM:SS) 또는 실행 횟수 | 전부 ("1h30m" 형식) | ✅ |
| 램프업: 사용, 프로세스/스레드 유형, 처음 수, 증가량, 첫 대기, 간격, 그래프 | 유형만 vuser 하나로, 나머지 전부 | 🔁 |
| 고급: 샘플링 간격, 무시할 샘플, safe distribution, 에러가 많아도 계속, param | 전부, 타임아웃·graceful stop·TLS 추가 | ✅ |
| 예약 실행, 복제, 태그, 설명 | 전부 | ✅ |
| 실행: vuser, 프로세스·스레드 수, 실행 시간/횟수, TPS 그래프, 중지 | 프로세스·스레드 수 대신 에이전트×vuser | ✅ |
| 실행: 샘플링 표(최근/누적): 테스트 ID, 이름, 성공, 에러, MTT, TPS, Peak TPS, MTTFB, 응답 바이트/초 | 전부 | ✅ |
| 실행: 에이전트 상태, 대상 서버 상태 | 전부, 차트 추가 | ✅ |
| 리포트: TPS, MTT, MTTFB, vuser, 에러 차트 + 테스트별 차트 | 전부, 백분위·응답 바이트 추가 | ✅ |
| 리포트: 실행·성공 수, 에러, Peak TPS, MTT, 시작·종료, 무시한 샘플, 대상 호스트 | 전부, MTT 표준편차 추가 | ✅ |
| 리포트: 대상 서버 CPU, 메모리, 받은/보낸 바이트, 사용자 지표 1~5 | 에이전트 모니터링만 있음 | ❌ |
| 리포트: CSV 다운로드, 로그, 코멘트 | 전부, JSON·인쇄 추가 | ✅ |
| 스크립트: 목록(이름, 커밋, 수정일, 리비전, 크기), 폴더, 업로드, 삭제, 다운로드 | 다운로드는 편집기에서 복사 | ✅ |
| 스크립트: URL·헤더·쿠키·파라미터·본문으로 만들기, 편집, 검증, 리비전 | 전부 (Groovy/Jython 대신 Lua) | ✅ |
| 스크립트: GitHub 저장소 연동 | 없음 | ⏳ |
| 에이전트: 상태, IP, 포트, 이름, 리전, 버전, 승인, 중지, 업데이트, CPU·메모리 상세 | 업데이트 빼고 전부, 네트워크 추가 | ✅ |
| 사용자 관리, 로그인, 공지, 시스템 설정, 스크립트 콘솔, 웹훅 | 없음 (README 로드맵 M3) | ⏳ |

✅ 같음 · 🔁 sgrinder 방식으로 바꿈 · ⏳ 아직 없음

## 폴더 구조 (FSD)

```
src/
  app/        진입점, 라우터, 전역 스타일, Provider
  pages/      home, tests, new-test, test-detail, scripts, script-edit, agents, agent-detail
  widgets/    app-header, test-table, test-composer, live-dashboard, report-view,
              script-browser, script-workbench, agent-table, agent-monitor
  features/   configure-test, validate-script, start-test, stop-test, delete-tests,
              test-comment, export-report, save-script, create-script, script-files, agent-control
  entities/   test-run (조회, 실시간 스토어, 차트, 샘플링 표, 로그), monitor, script, agent
  shared/     api (계약 타입, HTTP 클라이언트, 목업 엔진), lib (포맷, 시계열), ui, config
```

위 레이어는 아래 레이어만 import 하고, 각 슬라이스는 `index.ts` 로만 밖에 노출합니다.

## 높은 TPS 에서도 부드러운 이유

엔진은 요청마다 이벤트를 보내지 않고 **1초에 한 번 집계한 Tick** 만 보냅니다. 그래서 대상이 초당 5만 건이든 50만 건이든 브라우저가 받는 양은 같습니다. 화면 쪽은:

1. Tick 을 열 단위 배열(`shared/lib/time-series.ts`)에 제자리로 덧붙임. 복사 없음
2. React 에는 작은 상태 객체만 알리고, 차트는 버전 숫자가 바뀔 때만 `requestAnimationFrame` 에서 `uPlot.setData` 한 번
3. uPlot 은 캔버스라 1시간(3,600점) × 4개 차트도 가벼움. 사용자가 확대해 둔 범위는 새 데이터가 와도 유지

## 컨트롤 API 계약

화면은 아래 계약을 지키는 목업(`src/shared/api/mock`)으로 개발했고, `sgrinder serve`(`crates/controller`)가 같은 계약을 구현합니다. `sgrinder serve` 를 띄우고 `npm run dev:engine` 으로 붙거나, 저장소 루트에서 `docker compose up` 하면 컨트롤러가 빌드된 화면을 직접 내놓습니다. 타입 정의는 `src/shared/api/types.ts`, 메서드 목록은 `src/shared/api/client.ts` 에 있습니다. `Tick`, `Report`, `LatencySummary`, `Options` 는 엔진 구조체를 serde 로 직렬화한 모양에 필드를 더한 것입니다.

엔진에 새로 필요한 값: Tick 의 `mean_ms`, `mttfb_ms`, `bytes`, `per_request`(요청 이름별 구간 값), LatencySummary 의 `stddev_ms`, `mttfb_ms`, `peak_rps`, Report 의 `monitors`. 단계 램프업, 샘플링 간격, 무시할 샘플, 대상 서버 모니터링, 에이전트, 스크립트 저장소는 컨트롤러(M1) 몫입니다.

### 테스트

| 메서드 | 경로 | 요청 | 응답 |
|---|---|---|---|
| GET | `/api/tests?q=&tag=&filter=all\|running\|ready\|scheduled\|done&script=&page=&size=` | | `TestListPage` (`items`, `total`, `tags`). `script` 는 그 스크립트로 돈 테스트만 (추이·비교용) |
| PUT | `/api/tests/:id/baseline` | `{ baseline }` | `204`. 같은 스크립트의 기준 실행은 하나. 리포트가 끝난 테스트만 |
| POST | `/api/tests` | `CreateTestRequest` (`name`, `description`, `tags`, `config`, `scheduled_at_unix_ms`, `start`) | `TestRun`. `start: false` 면 저장만 (`ready`), 아니면 `queued` 또는 `scheduled` |
| PUT | `/api/tests/:id` | `CreateTestRequest` | `TestRun`. `ready` 인 테스트만 고칠 수 있고, 아니면 `409` |
| POST | `/api/tests/:id/start` | `{ scheduled_at_unix_ms }` (생략 가능) | `TestRun`. `ready` 인 테스트를 실행하거나 예약. 아니면 `409` |
| GET | `/api/tests/:id` | | `TestRun` (끝났으면 `report` 포함) |
| POST | `/api/tests/:id/stop` | | `204`. 실행 중이면 중지, 예약이면 취소 |
| POST | `/api/tests/delete` | `{ ids }` | `204`. 실행 중인 테스트가 있으면 `409` |
| PUT | `/api/tests/:id/comment` | `{ comment }` | `204` |
| WS | `/api/tests/:id/live` | | `LiveEvent` 스트림 (아래) |

`config` 는 `TestConfig` 입니다: `agents`, `vusers_per_agent`, `region`, `script_path`, `script_revision`, `target_hosts[{domain, ip}]`, `threshold`(`duration`\|`iterations`), `duration`, `iterations`, `ramp_up{enabled, initial, step, initial_sleep, interval}`, `sampling_interval`, `ignore_samples`, `safe_distribution`, `ignore_too_many_errors`, `param`, `graceful_stop`, `timeout`, `insecure`, `slo{max_error_rate_pct, max_p95_ms, min_tps, abort_on_breach, abort_window_secs}`, `load_model`(`vusers`\|`rate`), `rate`(모든 에이전트 합계 초당 반복, 에이전트끼리 나눔), `env[{name, value}]`(전역 값 덮어쓰기). 테스트를 만들 때 스크립트가 읽는 데이터 파일(`data.csv("…")`)을 스크립트 폴더 기준으로 찾아 그 리비전으로 고정하고 `TestRun.data_files` 에 남깁니다. 리포트에는 `dropped_iterations`, `error_samples`, `abort_reason`(`end_reason: slo_breach`), `counted_secs`(무시한 샘플을 뺀 통계 시간), `lost_agents`(끝까지 돌지 못한 에이전트)가 붙습니다.

상태: `scheduled` → `queued` → `running` → (`stopping`) → `finished` \| `stopped`. 시작 전에 실패하면 `failed`(`error` 에 이유), 예약을 취소하면 `canceled`.

### 스크립트, 에이전트

| 메서드 | 경로 | 요청 | 응답 |
|---|---|---|---|
| GET | `/api/scripts` | | `ScriptEntry[]` (파일과 폴더 전부) |
| GET | `/api/scripts/file?path=&revision=` | | `ScriptFile` |
| PUT | `/api/scripts/file` | `{ path, content, message }` | `{ revision }` |
| POST | `/api/scripts/folder` | `{ path }` | `204` |
| POST | `/api/scripts/delete` | `{ paths }` | `204` (폴더면 안의 것까지) |
| GET | `/api/scripts/revisions?path=` | | `ScriptRevision[]` (최신순) |
| POST | `/api/scripts/validate` | `{ content, target_hosts, path?, env? }` | `ScriptValidation` (`ok`, `log`, `options`). `path` 를 주면 데이터 파일을 그 폴더에서 찾고, 실패한 요청은 샘플로 로그에 남김 |
| GET | `/api/env` | | `GlobalVar[]` (`name`, `secret`, `value`(비밀값이면 `null`), `hint`(끝 두 글자)) |
| PUT | `/api/env` | `[{ name, secret, value }]` | `GlobalVar[]`. 전체를 바꿈. 비밀값의 `value: null` 은 기존 값 유지. 비밀값은 AI 키와 같은 키로 암호화 |
| GET | `/api/agents` | | `Agent[]` |
| PUT | `/api/agents/:id/approved` | `{ approved }` | `204` |
| POST | `/api/agents/stop` · `/api/agents/update` | `{ ids }` | `204` |
| GET | `/api/agents/:id/monitor` | | `MonitorSample[]` (최근 5분) |

에러 응답은 `4xx/5xx` + `{ "error": "사람이 읽을 메시지" }` 입니다.

### AI 도우미

| 메서드 | 경로 | 요청 | 응답 |
|---|---|---|---|
| GET | `/api/assistant/settings` | | `{ configured, key_hint, model, models[{id, label}], persisted }`. 키 자체는 내려오지 않음 |
| PUT | `/api/assistant/settings` | `{ api_key?, model? }` | `{ settings, warning }`. 키는 Claude API 로 확인한 뒤 암호화해 저장. 틀린 키는 `400` |
| DELETE | `/api/assistant/settings/key` | | 설정 |
| POST | `/api/assistant/chat` | `{ messages, input?, context?, decisions? }` | NDJSON 스트림 (아래). 키가 없으면 `412` |

대화(`messages`, Claude Messages API 형식)는 브라우저가 들고 있다가 매번 통째로 보냅니다. 컨트롤러는 대화 상태를 갖지 않고, 키를 붙여 Claude 에 스트리밍으로 묻고, 도구를 자기 API 로 실행해서 결과를 이어 붙입니다. `context` 는 지금 화면(`path`, `title`, `test_id`, `script_path`, `agent_id`)으로, 사용자 메시지 앞에 `<page_context>` 로 붙습니다.

스트림의 줄마다 JSON 하나: `text`·`thinking`(조각), `tool_start`(`id`, `name`, `input`), `tool_end`(`id`, `name`, `ok`, `summary`), `confirm`(`items`), `screen`(`calls`), `notice`, `error`, 마지막에 `done`(`messages`, `pending`, `model`).

트래픽을 보내는 도구(`save_script`, `validate_script`, `create_test`)를 Claude 가 부르면 실행하지 않고 `confirm` 으로 승인 카드(`title`, `details`, 스크립트에서 읽은 `targets`·`new_targets`, `warnings`, `script`)를 보낸 뒤 `pending: true` 로 끝냅니다. 사용자가 고르면 `decisions: [{ id, approved }]` 로 다시 보내고, 승인된 것만 실행됩니다. 결정 없이 새 메시지를 보내면 그 작업은 실행되지 않은 것으로 Claude 에 알립니다. 조회 도구와 `stop_test` 는 바로 실행합니다.

화면을 다루는 도구(`read_screen`, `open_page`, `set_fields`, `press`, `point_at`, `undo_changes`)는 브라우저가 실행합니다. 컨트롤러는 `screen` 이벤트로 `calls: [{ id, name, input }]` 를 보내고 `pending: true` 로 끝내며, 브라우저는 실행한 뒤 `screen_results: [{ id, ok, content }]` 를 붙여 다시 요청합니다. 외부 AI(MCP)에는 내보내지 않습니다.

### WebSocket 메시지

```jsonc
// 접속(재접속) 직후 한 번: 지금까지의 전체 타임라인과 모니터 값
{ "type": "snapshot", "test": TestRun, "timeline": Tick[], "monitors": MonitorSeries[], "error_samples": ErrorSample[] }
// 새로 모인 실패 요청 샘플 (method, url, status, error, 요청·응답 헤더와 본문 앞 4KB, 비밀값은 ••••)
{ "type": "error_samples", "samples": ErrorSample[] }
// sampling_interval 마다
{ "type": "tick", "tick": { "elapsed_secs": 12, "active_vusers": 50, "target_vusers": 50,
  "requests": 9120, "errors": 3, "rps": 9120, "p50_ms": 4.1, "p95_ms": 11.2, "p99_ms": 19.8,
  "mean_ms": 5.0, "mttfb_ms": 3.2, "bytes": 4560000, "failed_checks": 0, "new_script_errors": [], "dropped_iterations": 0,
  "per_request": { "home": { "requests": 4560, "errors": 1, "mean_ms": 4.2, "mttfb_ms": 2.9, "bytes": 1368000 } } } }
// 에이전트·대상 서버 자원 사용량
{ "type": "monitor", "kind": "target", "name": "api.shop.local",
  "sample": { "elapsed_secs": 12, "cpu_pct": 41.5, "mem_used_bytes": 2.3e9, "mem_total_bytes": 1.6e10,
              "rx_bps": 1.6e6, "tx_bps": 4.5e6, "custom": [24, 0] } }
// 진행 메시지
{ "type": "log", "entry": { "at_unix_ms": 1765850000000, "level": "info", "source": "agent-1", "message": "..." } }
// 상태가 바뀔 때
{ "type": "status", "status": "stopping", "error": null }
// 끝나면 마지막으로 한 번 (CLI --out JSON 과 같은 Report + monitors)
{ "type": "report", "report": Report }
```

클라이언트는 끊기면 1, 2, 4 … 최대 10초 간격으로 다시 접속하고, 서버는 재접속마다 `snapshot` 을 다시 보내면 됩니다. 같은 `elapsed_secs` 가 두 번 와도 클라이언트가 덮어써서 중복되지 않습니다.

## 용어 도움말 (초보자용)

화면의 점선 밑줄 용어에 마우스를 올리면 설명 툴팁이 뜹니다. 그대로 0.9초 두거나 클릭하면 툴팁이 고정되고, 고정된 툴팁 안의 용어에 다시 올리면 다음 툴팁이 겹쳐 열립니다(드릴다운, 최대 10단계). 마우스가 벗어난 툴팁은 위에서부터 닫히고, Esc 는 맨 위 하나, 바깥 클릭이나 스크롤은 전부 닫습니다.

- 내용: 글은 `src/shared/i18n/locales/<언어>/terms.ts`, 분류와 "함께 보기"는 `src/shared/glossary/terms.ts`. 본문에서 `[[id]]` 나 `[[id|표시 문구]]` 로 다른 용어를 링크합니다. 링크가 모두 실제 용어를 가리키는지 테스트가 확인합니다.
- 사용: `<Term id="tps">TPS</Term>` (`@/shared/ui`).
- `/glossary` 에서 전체 목록과 검색, 헤더의 "용어 도움말" 버튼으로 켜고 끕니다(localStorage `sgrinder.hints`).

## AI 가 다루는 화면 요소 (`shared/screen`)

요소에 `data-ui="이름"`(kebab-case)을 달면 AI 도우미가 읽고, 짚고, 입력칸이면 값을 바꿀 수 있습니다.

- 버튼은 `data-ui-press` 가 있어야 AI 가 누를 수 있습니다. 부하를 쏘거나, 스크립트를 저장하거나, 지우거나, 승인하는 버튼에는 달지 않습니다. 허용 목록은 `screen.test.ts` 가 확인합니다.
- `data-ui-secret` 이 있거나 password 칸이면 값이 AI 로 가지 않습니다.
- `data-ui-form` 안에 저장하지 않은 입력이 있으면 AI 가 마음대로 다른 화면으로 옮기지 못합니다.
- 코드에서 직접 짚기: `pointAt([{ target: 'goal-p95', note: '설명' }])`, 차트 구간은 `from_secs`·`to_secs`, 지우기는 `clearPointers()`. `note`를 빼면 테두리만 그립니다(튜토리얼이 이렇게 씁니다). API 키가 없어도 됩니다.

말풍선의 "측정값"은 차트에 그려진 엔진 값에서 가장 작은 값과 큰 값을 고른 것입니다. AI 가 쓴 숫자가 아닙니다.

## 먼저 알리기

실행 중인 테스트를 지켜보다가 이상이 보이거나 끝나면 도우미가 먼저 알립니다. 정해진 규칙으로만 판단하고 Claude 를 부르지 않으므로 API 키도 비용도 없습니다. 브라우저에서 돌기 때문에 화면을 열어 둔 동안만 알리고, 리포트에는 언제 열어도 같은 결과가 나옵니다.

- 규칙: `src/entities/test-run/model/insights.ts` 의 `findInsights`. 3구간 연속 벗어나야 하고, 비슷한 vuser 수일 때의 값하고만 비교합니다. 에러 급증, p95 가 평소의 2배 이상, TPS 40% 넘게 하락, 포화(vuser 를 늘려도 TPS 가 그대로), 서서히 느려짐을 찾습니다.
- 다음 테스트: `suggestNext` 가 하나만 고릅니다. 링크(`/tests/new?from=…&vusers=…`)는 값을 채워 열 뿐이고 저장과 실행은 사람이 합니다.
- 알림, 목록, 제안 카드: `src/features/run-insights`. 끄는 곳은 설정의 AI 도우미.

## 다국어

처음 온 사람은 브라우저 언어와 상관없이 영어로 봅니다. 헤더의 지구본 메뉴나 설정에서 바꾸면 이 브라우저에 저장하고(localStorage `sgrinder.lang`) 화면을 다시 불러옵니다. 언어: 영어, 한국어, 일본어, 중국어(간체), 스페인어, 포르투갈어(브라질), 프랑스어, 독일어. 영어는 늘 들어 있고 나머지는 고른 언어 하나만 내려받습니다.

- 문구: `src/shared/i18n/locales/<언어>/messages.ts`. 영어에 키를 먼저 추가하면, 빠진 언어는 타입 검사에서 걸립니다.
- 쓰는 법: 문자열은 `tx('home.title', { n: 3 })`, 문장 안에 용어나 링크를 넣을 때는 `tr('key', { term: <Term id="tps">TPS</Term> })`. `{n}` 은 값, `{n|agent|agents}` 는 수에 따라 바뀌는 낱말입니다.
- 컨트롤러 문구: 컨트롤러는 로그와 에러를 영어로만 만들고 저장합니다. 화면이 `serverText()` 로 번역하며, 모르는 문구는 영어 그대로 보여 줍니다. 러스트 문구를 고치면 `locales/en/server.ts` 도 같이 고칩니다(`server-messages.test.ts` 가 어긋난 것을 잡습니다).
- 언어 추가: `locales/<코드>/` 폴더를 만들고 `locale.ts` 의 `LANGUAGES` 와 `LOADERS` 에 한 줄씩 넣습니다. 값 자리와 용어 링크가 영어와 같은지 `locales.test.ts` 가 확인합니다.
