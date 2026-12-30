# sgrinder

**English** | [한국어](docs/readme/README.ko.md) | [日本語](docs/readme/README.ja.md) | [简体中文](docs/readme/README.zh-CN.md) | [Español](docs/readme/README.es.md) | [Português](docs/readme/README.pt-BR.md) | [Français](docs/readme/README.fr.md) | [Deutsch](docs/readme/README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**Distributed HTTP load testing with numbers you can trust, on hardware you already have.**

sgrinder is an open source load testing tool written in Rust. You write tests in Lua and run them from the command line, a terminal UI (TUI), or a web UI with many agents. Results appear live. It is inspired by [nGrinder](https://github.com/naver/ngrinder).

![Report of a finished test in the web UI: all goals met, 2,595 requests per second on average, p95 of 74.2 ms](docs/images/report.png)

Prefer to stay in the terminal? `sgrinder tui` needs no browser, so it also works over SSH:

![A test running in the terminal UI: requests per second, response times, failed requests and virtual users, updated live](docs/images/tui.png)

## Why sgrinder

- **Accurate.** In our tests, every request and error sgrinder reported matched the target server's own count. Latency stayed within about 0.3 ms of the server's own timing, even with 400 busy virtual users.
- **Light.** 100 virtual users at full speed on one core used 22 MB of memory. There is no JVM to install or tune.
- **It always finishes.** A server that never answers or a script stuck in a loop cannot hold a test open. If an agent loses its controller, it stops sending load.
- **It fails early and clearly.** A test whose setup keeps failing stops right away. Connection errors, timeouts, HTTP errors and script errors are counted separately.
- **Percentiles are real.** Agents send full histograms and the controller merges them, so p95 and p99 are never averages of averages.

## How it compares

On 2026-12-26 we ran sgrinder and [Gatling](https://gatling.io) with the same scenarios on the same 4-core machine. Both opened one connection for each virtual user.

| | sgrinder | Gatling |
|---|---|---|
| p99 latency at 400 users (server's own timing: 100.01 ms) | **100.22 ms** | 101 ms |
| CPU time, 2,000 users for 60 s | **5.6 s** | 19.3 s |
| Memory, 2,000 users | **141 MB** | 244 MB |
| CPU time, 10,000 users for 60 s | **25 s** | 41 s |
| Memory, 10,000 users | 594 MB | **386 MB** |
| Requests per second on one core, after warm-up | 75,361 | 76,613 |

Maximum throughput per core is a tie: the gap is within measurement error. When users pause between requests, as real people do, sgrinder needs less CPU. Gatling uses less memory at 10,000 users.

The figures are for sgrinder commit `2d35631`, built with `scripts/build-pgo.sh`, like the Linux and macOS downloads after version 0.3.0. A plain `cargo build --release` is about 10% slower at maximum throughput. We also compared an older version with k6, JMeter and Locust. [Benchmark details and limits](docs/benchmarks.md)

## Quick start

### Install and start

Linux or macOS:

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell):

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

The web UI opens at <http://localhost:7777>, with one agent ready to use. Only your own computer can reach it. The installer needs no admin rights. If `sgrinder` is not found, open a new terminal or follow the hint the installer printed.

New to load testing? Click **Start the tutorial** on the home page. It walks you through a first test in about 5 minutes and needs no API key.

### Agents on other computers

For more load than one computer can produce, install sgrinder on the others the same way. Use the address of the first computer here:

```bash
sgrinder start --listen 0.0.0.0:7777                 # the first computer
sgrinder agent --controller http://192.168.0.10:7777 # every other computer
```

Then approve each new agent on the **Agents** screen. The [guide](docs/guide.md#agents-on-other-servers) shows how to skip that with a shared key.

The controller has no login yet. Keep port 7777 on a network you trust.

### Command line

Install sgrinder as above and save this as `first.lua`:

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

Then start a practice server in one terminal and test it from another with 200 virtual users for one minute:

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

Prefer a screen in the terminal? `sgrinder tui` lets you choose a script, watch the numbers live and read the report. It includes a practice test, so you can try it without writing anything.

To build from source instead, you need a [Rust toolchain](https://rustup.rs) and a C compiler: `cargo build --release`.

## Write a test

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

Add `--rate 500` to start 500 iterations every second no matter how slow the server gets. See the [script reference](docs/guide.md#scripts-lua-54).

## What you get

- **Web UI:** a script editor with revisions, live charts, reports, scheduled runs, and side-by-side comparison of runs.
- **Terminal UI (TUI):** set up a test, watch it live and read the report with `sgrinder tui`. It runs the test on the machine you are on, and its screen is in English or Korean. [More in the guide](docs/guide.md#terminal-ui)
- **Pass or fail:** set goals for error rate and p95, and stop a test automatically when it breaks them.
- **Script import:** start from a URL, a `curl` command, or a HAR file.
- **Easy agents:** agents only connect out to the controller, so they work behind NAT and firewalls with no open ports.
- **AI, if you want it:** an assistant that uses your Claude API key, and an MCP server for tools such as Claude Code and Cursor. A person must approve any action that sends traffic.

## Status

sgrinder is young, so try it on a staging system first. Not available yet:

- protocols other than HTTP/1.1 (such as HTTP/2, gRPC and WebSocket)
- user accounts and permissions
- monitoring of the target server
- Prometheus export

## Learn more

- [Guide](docs/guide.md): deployment, settings, script reference, AI and MCP
- [Benchmarks](docs/benchmarks.md): method, full results, and where other tools win

Found a bug, a wrong number, or an awkward translation? Please [open an issue](https://github.com/seongmincho33/sgrinder/issues) in any language.

Want to help? Everyone is welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems [privately](SECURITY.md).

Only test systems you own or have permission to test.

## License

[Apache License 2.0](LICENSE)
