# sgrinder web

The web UI to create, start, stop and watch load tests, and to read their reports.

- Vite + React 19 + TypeScript
- Folder structure: [Feature-Sliced Design](https://feature-sliced.design) (rules checked with `npm run lint:fsd`)
- Live charts: [uPlot](https://github.com/leeoniya/uPlot) (canvas, light even with tens of thousands of points)
- Script editor: CodeMirror 6 with Lua highlighting (downloaded only when first opened)
- Server state: TanStack Query. Live stream: WebSocket

## Run it

```bash
cd web
npm install
npm run dev          # runs on a mock engine in the browser (no server needed)
npm run dev:engine   # connects to the control API of a real engine (127.0.0.1:7777 by default)
```

To use another engine address, run `SGRINDER_ENGINE=http://host:port npm run dev:engine`.

| Command | What it does |
|---|---|
| `npm test` | Unit tests (Vitest) |
| `npm run lint` | oxlint |
| `npm run lint:fsd` | Checks the FSD layer and slice rules (Steiger) |
| `npm run build` | Type check, then production build (`dist/`) |

## Screens

| Path | Contents |
|---|---|
| `/` Home | What is running now, the latest results, and what runs next. The first 3 steps when there are no tests yet |
| `/tests` Tests | Search, tag filter, all/running/scheduled filter, delete the selection, stop a run or cancel a schedule, pages. Columns: state, name and tags, script, start (or scheduled) time, stop condition, vusers (agents × vusers), TPS, Peak TPS, MTT, error rate, p95 |
| `/tests/new` New test | Name, tags and description; number of agents (shows how many are available), region, vusers per agent; script, revision and resources; target hosts (domain=IP); time or iterations; stepped ramp-up (initial vusers, step, first wait, interval) with a preview chart; advanced options (sampling interval, samples to ignore, staggered start, continue despite many errors, param, timeout, graceful stop, skip TLS verification); script validation. The main action is "Save" (ready), then run or schedule on the test screen. The second button is "Save and run now" (nGrinder's Save / Save & Start) |
| `/tests/:id` Live | Run bar pinned to the top (elapsed and remaining time, vusers, TPS, p95, error rate, red stop button) and the verdict on the goals. Vusers, TPS and Peak TPS, MTT, MTTFB and p95, successes and errors, progress. Table by request (latest interval or accumulated), 7 charts, charts by request, state and charts of agents, progress log, stop |
| `/tests/:id` Report | Pass, warning or fail against the goals (SLO), 4 key numbers, and views for summary, response time analysis (steps of a request, heatmap), requests, status codes, errors and monitoring. Summary (vusers, average and peak TPS, MTT and its standard deviation, MTTFB, runs, successes, errors, percentiles, duration), charts, charts and statistics by request, status codes, kinds of errors, checks, script errors, agent monitoring (CPU, memory, network), comment, settings, log. Export as JSON, CSV, log or print, and clone |
| `/compare?ids=a,b` Compare | Key figures of 2 to 4 finished runs (change from the baseline run, or from the oldest one, and better or worse; within ±5% counts as similar), TPS and p95 charts over each other, and differences in settings. Warns if the load settings differ. Select runs in the list and press "Compare" |
| `/security` Security | Separate from load tests. Address of one server (or one of the recently tested ones), agent and IP, confirmation, start; past checks |
| `/security/:id` Security check | What is worth checking (open ports, encryption, web settings, versions) and how to fix it; check again, delete |
| `/connection` Connection | Address, optional text to look for, number of tries, agents and IP, start; past checks |
| `/connection/:id` Connection check | The five steps (name, port, encryption, answer, content) lighting up one by one, for each agent; what is wrong and what to ask; time of each try as a chart and a table; check again, stop, delete |
| `/scripts` Scripts | Browse folders; new script from one URL, a pasted curl command or a HAR file (choose hosts, drop static files, keep think time, address in `env.BASE_URL`); create folders; upload resources; delete the selection |
| `/scripts/edit` Edit | Lua editor, save with a commit message (adds a revision), view and restore revisions, validate (log of one run with 1 vuser), create a test from this script |
| `/agents` Agents | State, IP and port, region, version (marks agents that need an update), CPU, memory and network, the running test, approve, stop, refresh interval |
| `/agents/discover` Nearby servers | Finds HTTP servers near an agent and suggests test targets and scripts |
| `/agents/:id` | Details of an agent, and charts of its CPU, memory and network over the last 5 minutes |
| `/settings` Settings | Script variables and secrets (`env.NAME`); Claude API key (checked, then stored encrypted on the controller; only the last 4 characters are shown) and model (Sonnet 5.5 by default; pick from the list or type a model ID); how the AI assistant is kept safe; MCP connection; language |
| `/glossary` Glossary | All terms, with search |
| Every screen | AI assistant at the bottom right: a chat that sends the current screen and test along, suggested questions for each screen, display of the tools it runs, approval cards for actions that send traffic (target server, size, permission box), changing fields on the screen with undo, and pointing at screen elements and stretches of charts |
| Every screen (tutorial) | An 8-step guide card that starts with `/?tutorial=1` (`features/tutorial`). It moves to the screen for each step, outlines elements that have a `data-ui` name, and changes its explanation according to what the user pressed. Progress is in localStorage `sgrinder.tutorial.v1`. No API key needed |

Charts share their cursor. Dragging zooms in and a double click shows everything. Timeline charts have a table view, and every chart has a single axis.

## Compared with nGrinder

Compared with the perftest, script and agent screens of nGrinder's front end (`ngrinder-frontend/src/js/components`).

| nGrinder | sgrinder | |
|---|---|---|
| List: state, name, script, start time, stop condition, TPS, MTT, error rate, vusers, owner | All but the owner, plus Peak TPS and p95 | ✅ (owner comes with user accounts) |
| List: search, tags, running/scheduled filter, delete the selection, stop | All | ✅ |
| List: small TPS chart in each row | No | ⏳ |
| Settings: number of agents, region, vusers per agent, total vusers | All | ✅ |
| Settings: number of processes and threads | A single "vusers per agent" (vusers are asynchronous, so there is nothing to split) | 🔁 |
| Settings: script, revision, script resources | All | ✅ |
| Settings: target hosts (domain, IP) | Pins a domain to an IP address | ✅ |
| Settings: time (HH:MM:SS) or number of runs | All (written as "1h30m") | ✅ |
| Ramp-up: on/off, by process or thread, initial number, step, first wait, interval, chart | By vuser only, otherwise all | 🔁 |
| Advanced: sampling interval, samples to ignore, safe distribution, continue despite many errors, param | All, plus timeout, graceful stop and TLS | ✅ |
| Schedule, clone, tags, description | All | ✅ |
| Running: vusers, processes and threads, time or runs, TPS chart, stop | Agents × vusers instead of processes and threads | ✅ |
| Running: sampling table (latest/accumulated) with test ID, name, successes, errors, MTT, TPS, Peak TPS, MTTFB, response bytes/s | All | ✅ |
| Running: agent state | All, plus charts | ✅ |
| Running: target server state | No | ⏳ |
| Report: charts of TPS, MTT, MTTFB, vusers and errors, and charts by test | All, plus percentiles and response bytes | ✅ |
| Report: runs and successes, errors, Peak TPS, MTT, start and end, ignored samples, target hosts | All, plus standard deviation of MTT | ✅ |
| Report: target server CPU, memory, received and sent bytes, custom metrics 1-5 | Agent monitoring only | ⏳ |
| Report: CSV download, log, comment | All, plus JSON and print | ✅ |
| Scripts: list (name, commit, date, revision, size), folders, upload, delete, download | To download, copy from the editor | ✅ |
| Scripts: create from URL, headers, cookies, parameters and body; edit, validate, revisions | All (Lua instead of Groovy/Jython) | ✅ |
| Scripts: GitHub repository | No | ⏳ |
| Agents: state, IP, port, name, region, version, approve, stop, update, CPU and memory details | All but the update, plus network | ✅ |
| User management, login, announcements, system settings, script console, webhooks | No | ⏳ |

✅ the same · 🔁 done the sgrinder way · ⏳ not available yet

## Folder structure (FSD)

```
src/
  app/        entry point, router, global styles, providers
  pages/      one folder for each screen above
  widgets/    app-header, test-table, test-composer, live-dashboard, report-view, script-browser,
              script-workbench, agent-table, agent-monitor, assistant-panel, mcp-approvals, intro-splash
  features/   one folder for each thing a user can do: configure-test, start-test, create-script,
              export-report, assistant-chat, tutorial, run-insights, ...
  entities/   test-run (queries, live store, charts, sampling table, log), monitor, script, agent, env
  shared/     api (contract types, HTTP client, mock engine), i18n, glossary, screen, lib, ui, config
```

A layer imports only from the layers below it, and each slice is used only through its `index.ts`.

## Why it stays smooth at high TPS

The engine does not send an event for every request. It sends one **Tick, aggregated once per second**. The browser therefore receives the same amount whether the target handles 50,000 or 500,000 requests per second. On the screen side:

1. Ticks are appended in place to column arrays (`shared/lib/time-series.ts`), without copying.
2. React is told only about a small state object. A chart calls `uPlot.setData` once in `requestAnimationFrame`, and only when a version number changes.
3. uPlot draws on a canvas, so 4 charts of one hour (3,600 points) are light. A range the user zoomed into is kept when new data arrives.

## Control API contract

The screens can run on a mock (`src/shared/api/mock`) that keeps the contract below, and `sgrinder serve` (`crates/controller`) implements the same contract. Start `sgrinder serve` and connect with `npm run dev:engine`, or build the UI with `VITE_API=http npm run build` and run `cargo run -- start --web-dir web/dist` in the root of the repository, where the controller serves it itself. Types are defined in `src/shared/api/types.ts` and the methods are listed in `src/shared/api/client.ts`. `Tick`, `Report`, `LatencySummary` and `Options` are the engine's structures serialized with serde, with some fields added.

The routes for nearby-server discovery and MCP are not listed here. See `crates/controller/src/server.rs`.

### Tests

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/tests?q=&tag=&filter=all\|running\|ready\|scheduled\|done&script=&page=&size=` | | `TestListPage` (`items`, `total`, `tags`). `script` returns only tests that ran that script (for trends and comparison) |
| PUT | `/api/tests/:id/baseline` | `{ baseline }` | `204`. One baseline run per script. Only for tests that have a report |
| POST | `/api/tests` | `CreateTestRequest` (`name`, `description`, `tags`, `config`, `scheduled_at_unix_ms`, `start`) | `TestRun`. With `start: false` it is only saved (`ready`), otherwise `queued` or `scheduled` |
| PUT | `/api/tests/:id` | `CreateTestRequest` | `TestRun`. Only a `ready` test can be changed, otherwise `409` |
| POST | `/api/tests/:id/start` | `{ scheduled_at_unix_ms }` (optional) | `TestRun`. Runs or schedules a `ready` test, otherwise `409` |
| GET | `/api/tests/:id` | | `TestRun` (with `report` if finished) |
| POST | `/api/tests/:id/stop` | | `204`. Stops a running test, cancels a scheduled one |
| POST | `/api/tests/delete` | `{ ids }` | `204`. `409` if one of them is running |
| PUT | `/api/tests/:id/comment` | `{ comment }` | `204` |
| GET | `/api/security` | | `SecuritySummary[]`, newest first |
| POST | `/api/security` | `{ address, ip?, agent_id?, confirmed: true }` | `SecurityCheck`. `400` without the confirmation or for a bad address, `409` while a load test or another check runs, or if no agent can check |
| GET | `/api/security/options?test=` | | Servers of recent tests (or of one), agents that can check, and whether a load test runs |
| GET, DELETE | `/api/security/:id` | | `SecurityCheck`, or `204` |
| GET | `/api/connection` | | `ConnectionSummary[]`, newest first |
| POST | `/api/connection` | `{ address, ip?, expect?, tries?, agent_ids? }` | `ConnectionCheck`. `400` for a bad address or number of tries, `409` while a load test or another check runs, or if no agent can check |
| GET | `/api/connection/options` | | Servers of recent tests, agents that can check, and whether a load test runs |
| GET, DELETE | `/api/connection/:id` | | `ConnectionCheck`, or `204` |
| POST | `/api/connection/:id/stop` | | `204` |
| WS | `/api/tests/:id/live` | | Stream of `LiveEvent` (below) |

`config` is a `TestConfig`: `agents`, `vusers_per_agent`, `region`, `script_path`, `script_revision`, `target_hosts[{domain, ip}]`, `threshold` (`duration`\|`iterations`), `duration`, `iterations`, `ramp_up{enabled, initial, step, initial_sleep, interval}`, `sampling_interval`, `ignore_samples`, `safe_distribution`, `ignore_too_many_errors`, `param`, `graceful_stop`, `timeout`, `insecure`, `slo{max_error_rate_pct, max_p95_ms, min_tps, abort_on_breach, abort_window_secs}`, `load_model` (`vusers`\|`rate`), `rate` (iterations per second of all agents together, split between them), `env[{name, value}]` (overrides global values). When a test is created, the data files its script reads (`data.csv("…")`) are looked up relative to the script's folder, pinned to their current revisions, and listed in `TestRun.data_files`. Reports also have `dropped_iterations`, `error_samples`, `abort_reason` (`end_reason: slo_breach`), `counted_secs` (time the statistics cover, without ignored samples) `lost_agents` (agents that did not finish the test), `heatmap` (requests by finishing time and response time, at most 240 columns), and `phases` in every latency summary (time per step: dns, tcp, tls, wait, receive; the percentiles of a step cover only requests that had it).

States: `scheduled` → `queued` → `running` → (`stopping`) → `finished` \| `stopped`. A test that fails before it starts or loses an agent is `failed` (the reason is in `error`), and a canceled schedule is `canceled`.

### Scripts and agents

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/scripts` | | `ScriptEntry[]` (all files and folders) |
| GET | `/api/scripts/file?path=&revision=` | | `ScriptFile` |
| PUT | `/api/scripts/file` | `{ path, content, message }` | `{ revision }` |
| POST | `/api/scripts/folder` | `{ path }` | `204` |
| POST | `/api/scripts/delete` | `{ paths }` | `204` (a folder is deleted with its contents) |
| GET | `/api/scripts/revisions?path=` | | `ScriptRevision[]` (newest first) |
| POST | `/api/scripts/validate` | `{ content, target_hosts, path?, env? }` | `ScriptValidation` (`ok`, `log`, `options`). With `path`, data files are looked up in that folder. Failed requests are added to the log as samples |
| GET | `/api/env` | | `GlobalVar[]` (`name`, `secret`, `value` (`null` for a secret), `hint` (last two characters)) |
| PUT | `/api/env` | `[{ name, secret, value }]` | `GlobalVar[]`. Replaces all of them. `value: null` keeps the current value of a secret. Secrets are encrypted with the same key as the AI key |
| GET | `/api/agents` | | `Agent[]` |
| PUT | `/api/agents/:id/approved` | `{ approved }` | `204` |
| POST | `/api/agents/stop` | `{ ids }` | `204` |
| GET | `/api/agents/:id/monitor` | | `MonitorSample[]` (last 5 minutes) |

An error response is `4xx/5xx` with `{ "error": "message a person can read" }`.

### AI assistant

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/assistant/settings` | | `{ configured, key_hint, model, models[{id, label}], persisted }`. The key itself is never sent |
| PUT | `/api/assistant/settings` | `{ api_key?, model? }` | `{ settings, warning }`. The key is checked with the Claude API and then stored encrypted. `400` for a wrong key |
| DELETE | `/api/assistant/settings/key` | | The settings |
| POST | `/api/assistant/chat` | `{ messages, input?, context?, decisions?, screen_results? }` | NDJSON stream (below). `412` without a key |

The browser keeps the conversation (`messages`, in the format of the Claude Messages API) and sends all of it every time. The controller holds no conversation state. It adds the key, asks Claude with streaming, runs the tools through its own API, and appends the results. `context` is the current screen (`path`, `title`, `test_id`, `script_path`, `agent_id`) and is put before the user's message as `<page_context>`.

Each line of the stream is one JSON object: `text` and `thinking` (pieces), `tool_start` (`id`, `name`, `input`), `tool_end` (`id`, `name`, `ok`, `summary`), `confirm` (`items`), `screen` (`calls`), `notice`, `error`, and finally `done` (`messages`, `pending`, `model`).

When Claude calls a tool that sends traffic (`save_script`, `validate_script`, `create_test`), the controller does not run it. It sends an approval card with `confirm` (`title`, `details`, `targets` and `new_targets` read from the script, `warnings`, `script`) and ends with `pending: true`. Once the user has chosen, the browser sends `decisions: [{ id, approved }]`, and only approved actions run. If a new message is sent without a decision, Claude is told that the action did not run. Lookup tools and `stop_test` run right away.

Tools that work on the screen (`read_screen`, `open_page`, `set_fields`, `press`, `point_at`, `undo_changes`) are run by the browser. The controller sends `calls: [{ id, name, input }]` in a `screen` event and ends with `pending: true`. The browser runs them and sends another request with `screen_results: [{ id, ok, content }]`. These tools are not offered to outside AI tools (MCP).

### WebSocket messages

```jsonc
// Once, right after connecting or reconnecting: the whole timeline and monitor values so far
{ "type": "snapshot", "test": TestRun, "timeline": Tick[], "monitors": MonitorSeries[], "error_samples": ErrorSample[] }
// Newly collected samples of failed requests (method, url, status, error, headers and first 4 KB of the bodies, secrets as ••••)
{ "type": "error_samples", "samples": ErrorSample[] }
// Every sampling_interval
{ "type": "tick", "tick": { "elapsed_secs": 12, "active_vusers": 50, "target_vusers": 50,
  "requests": 9120, "errors": 3, "rps": 9120, "p50_ms": 4.1, "p95_ms": 11.2, "p99_ms": 19.8,
  "mean_ms": 5.0, "mttfb_ms": 3.2, "bytes": 4560000, "failed_checks": 0, "new_script_errors": [], "dropped_iterations": 0,
  "per_request": { "home": { "requests": 4560, "errors": 1, "mean_ms": 4.2, "mttfb_ms": 2.9, "bytes": 1368000 } } } }
// Resource use of an agent ("target" is reserved for target servers, which are not monitored yet)
{ "type": "monitor", "kind": "agent", "name": "agent-1",
  "sample": { "elapsed_secs": 12, "cpu_pct": 41.5, "mem_used_bytes": 2.3e9, "mem_total_bytes": 1.6e10,
              "rx_bps": 1.6e6, "tx_bps": 4.5e6, "custom": [] } }
// Progress messages
{ "type": "log", "entry": { "at_unix_ms": 1765850000000, "level": "info", "source": "agent-1", "message": "..." } }
// When the state changes
{ "type": "status", "status": "stopping", "error": null }
// Once, as the last message (the same Report as --out JSON on the command line, plus monitors)
{ "type": "report", "report": Report }
```

After a disconnect the client reconnects after 1, 2, 4 … up to 10 seconds, and the server sends a `snapshot` again each time. If the same `elapsed_secs` arrives twice, the client overwrites it, so nothing is counted double.

## Glossary tooltips (for beginners)

Hovering a term with a dotted underline shows an explanation. Staying on it for 0.9 seconds, or clicking, pins the tooltip. Hovering a term inside a pinned tooltip opens the next one on top (drill-down, up to 10 levels). Tooltips the mouse has left close from the top. Esc closes the top one, and a click outside or scrolling closes them all.

- Contents: the text is in `src/shared/i18n/locales/<language>/terms.ts`, and categories and "see also" are in `src/shared/glossary/terms.ts`. A body links to another term with `[[id]]` or `[[id|shown text]]`. A test checks that every link leads to a real term.
- Use: `<Term id="tps">TPS</Term>` (`@/shared/ui`).
- `/glossary` has the full list and a search. Hints are turned on and off in the header (localStorage `sgrinder.hints`).

## Screen elements the AI can use (`shared/screen`)

With `data-ui="name"` (kebab-case) on an element, the AI assistant can read it, point at it, and change its value if it is an input field.

- The AI can press a button only if it has `data-ui-press`. Never add it to a button that sends load, saves a script, deletes something or approves something. `screen.test.ts` checks the list of allowed buttons.
- With `data-ui-secret`, or in a password field, the value is never sent to the AI.
- While `data-ui-form` contains input that is not saved, the AI cannot move to another screen on its own.
- To point at something from code: `pointAt([{ target: 'goal-p95', note: 'explanation' }])`, with `from_secs` and `to_secs` for a stretch of a chart, and `clearPointers()` to clear it. Without `note` it draws only the outline (the tutorial does this). No API key is needed.

"Measured" in a bubble is the smallest and largest of the engine's values drawn in the chart. The AI does not write these numbers.

## Speaking up first

The assistant watches running tests and speaks up when it sees an anomaly or when a test ends. It uses fixed rules only and does not call Claude, so it needs no API key and costs nothing. It runs in the browser, so it speaks up only while a screen is open. The report shows the same findings whenever it is opened.

- Rules: `findInsights` in `src/entities/test-run/model/insights.ts`. A value must be off for 3 intervals in a row, and is compared only with values at a similar number of vusers. It finds bursts of errors, p95 at twice the usual value or more, TPS falling by more than 40%, saturation (TPS stays the same although vusers are added), and responses that slowly get slower.
- Next test: `suggestNext` picks just one. Its link (`/tests/new?from=…&vusers=…`) only opens the form with values filled in. A person saves and runs it.
- Notices, list and suggestion card: `src/features/run-insights`. They are turned off under AI assistant in the settings.

## Languages

First-time visitors see English, whatever their browser's language is. Changing it in the header's globe menu or in the settings stores the choice in this browser (localStorage `sgrinder.lang`) and reloads the page. Languages: English, Korean, Japanese, Chinese (Simplified), Spanish, Portuguese (Brazil), French and German. English is always included, and only the one other language that was chosen is downloaded.

- Text: `src/shared/i18n/locales/<language>/messages.ts`. Add a key to English first. The type check then fails for every language that lacks it.
- Use: `tx('home.title', { n: 3 })` for a string, and `tr('key', { term: <Term id="tps">TPS</Term> })` to put a term or link inside a sentence. `{n}` is a value, and `{n|agent|agents}` a word that depends on the number.
- Messages from the controller: the controller creates and stores logs and errors in English only. The UI translates them with `serverText()` and shows unknown ones in English. When you change a message in Rust, change `locales/en/server.ts` too (`server-messages.test.ts` catches mismatches).
- Adding a language: create the folder `locales/<code>/` and add one line each to `LANGUAGES` and `LOADERS` in `locale.ts`. `locales.test.ts` checks that value slots and term links match English.
