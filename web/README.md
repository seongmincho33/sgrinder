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

- **테스트 목록** `/` : 상태, vuser, 평균 TPS, 에러율, p95/p99. 실행 중인 테스트가 있으면 2초마다 갱신
- **새 테스트** `/tests/new` : Lua 스크립트 편집, 검증(`sgrinder check` 와 같음), vuser/시간/램프업/반복 덮어쓰기, 시작
- **테스트 상세** `/tests/:id`
  - 실행 중: 현재 TPS, p95, 에러율, 활성 vuser, 진행률 타일과 TPS / 응답 시간 백분위 / 에러 / vuser 차트, 새 스크립트 에러, 두 번 눌러 중지
  - 끝난 뒤: 요약, 같은 차트(드래그로 확대, 더블클릭으로 전체), 요청별 통계표, 상태 코드, 에러 종류, check, 스크립트 에러, 실행 옵션, JSON/CSV/인쇄 내보내기, 다시 실행

차트는 네 개가 커서를 공유하고, 모든 차트에 표 보기가 있습니다. 축은 차트마다 하나뿐입니다.

## 폴더 구조 (FSD)

```
src/
  app/        진입점, 라우터, 전역 스타일, Provider
  pages/      tests, new-test, test-detail
  widgets/    app-header, test-table, test-composer, live-dashboard, report-view
  features/   check-script, start-test, stop-test, export-report
  entities/   test-run (조회 훅, 실시간 스토어, 상태 배지, 타임라인 차트)
  shared/     api (계약 타입, HTTP 클라이언트, 목업 엔진), lib (포맷, 시계열), ui, config
```

위 레이어는 아래 레이어만 import 하고, 각 슬라이스는 `index.ts` 로만 밖에 노출합니다.

## 높은 TPS 에서도 부드러운 이유

엔진은 요청마다 이벤트를 보내지 않고 **1초에 한 번 집계한 Tick** 만 보냅니다. 그래서 대상이 초당 5만 건이든 50만 건이든 브라우저가 받는 양은 같습니다. 화면 쪽은:

1. Tick 을 열 단위 배열(`shared/lib/time-series.ts`)에 제자리로 덧붙임. 복사 없음
2. React 에는 작은 상태 객체만 알리고, 차트는 버전 숫자가 바뀔 때만 `requestAnimationFrame` 에서 `uPlot.setData` 한 번
3. uPlot 은 캔버스라 1시간(3,600점) × 4개 차트도 가벼움. 사용자가 확대해 둔 범위는 새 데이터가 와도 유지

## 컨트롤 API 계약 (엔진이 구현할 것)

엔진에는 아직 HTTP 서버가 없어서, 화면은 아래 계약을 지키는 목업(`src/shared/api/mock`)으로 개발했습니다. 엔진이 같은 계약으로 `sgrinder serve` 같은 명령을 내놓으면 `npm run dev:engine` 으로 바로 붙습니다. 타입 정의는 `src/shared/api/types.ts` 에 있고, `Tick`, `Report`, `LatencySummary`, `Options` 는 엔진 구조체를 serde 로 직렬화한 모양 그대로입니다.

| 메서드 | 경로 | 요청 | 응답 |
|---|---|---|---|
| GET | `/api/tests` | | `TestRunSummary[]` (최신순, 타임라인 없음) |
| POST | `/api/tests` | `{ name, script, overrides }` | `TestRun` (status `queued`) |
| GET | `/api/tests/:id` | | `TestRun` (끝났으면 `report` 포함) |
| POST | `/api/tests/:id/stop` | | `204`. `running` → `stopping` → `stopped` |
| POST | `/api/scripts/check` | `{ script }` | `{ ok: true, options }` 또는 `{ ok: false, error }` |
| WS | `/api/tests/:id/live` | | `LiveEvent` 스트림 (아래) |

`overrides` 는 CLI 플래그와 같은 의미입니다: `vusers`, `duration`, `ramp_up`, `iterations`, `graceful_stop`, `timeout`, `insecure`. 시간은 `"30s"`, `"5m"` 같은 문자열입니다.

에러 응답은 `4xx/5xx` + `{ "error": "사람이 읽을 메시지" }` 입니다. 스크립트 검증 실패로 시작을 못 하면 `400` 입니다.

상태: `queued` → `running` → (`stopping`) → `finished` | `stopped`, 또는 시작 전에 실패하면 `failed` (`error` 에 이유).

### WebSocket 메시지

```jsonc
// 접속(재접속) 직후 한 번: 지금까지의 전체 타임라인
{ "type": "snapshot", "test": TestRun, "timeline": Tick[] }
// 1초마다 (엔진 runner.rs 의 Tick 그대로)
{ "type": "tick", "tick": { "elapsed_secs": 12, "active_vusers": 50, "target_vusers": 50,
  "requests": 9120, "errors": 3, "rps": 9120, "p50_ms": 4.1, "p95_ms": 11.2, "p99_ms": 19.8,
  "failed_checks": 0, "new_script_errors": [] } }
// 상태가 바뀔 때
{ "type": "status", "status": "stopping", "error": null }
// 끝나면 마지막으로 한 번 (CLI --out JSON 과 같은 Report)
{ "type": "report", "report": Report }
```

클라이언트는 끊기면 1, 2, 4 … 최대 10초 간격으로 다시 접속하고, 서버는 재접속마다 `snapshot` 을 다시 보내면 됩니다. 같은 `elapsed_secs` 가 두 번 와도 클라이언트가 덮어써서 중복되지 않습니다.
