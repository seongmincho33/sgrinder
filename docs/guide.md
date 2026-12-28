# sgrinder guide

**English** | [한국어](guide.ko.md)

This guide covers deployment, scripts and AI connections in more detail than the [README](../README.md). For accuracy and speed measurements, see [benchmarks.md](benchmarks.md).

## Design principles

- **A test always ends.** When time is up, no new iterations start. Requests in flight get `graceful_stop` to finish, then they are cut off. A request that is cut off after waiting at least `graceful_stop` counts as an error (`no response`), with the time it waited as its response time. One that waited less says nothing about the server, so it is reported separately as unfinished. An unresponsive server or an endless loop in a script cannot hold a test open.
- **A broken test ends early.** If `init` fails for the first 5 virtual users with no success, or for all of them, the test ends as `init_failed` with exit code 1. A wrong login password does not cost you minutes of an empty test.
- **Errors are sorted, not hidden.** Connection failures, timeouts, HTTP 4xx/5xx and script errors are counted separately. New script errors are shown while the test runs. No error kills the process.
- **Statistics stay correct.** Percentiles come from merged HDR histograms, never from averaging percentiles.
- **Setup is simple.** One binary, no configuration file.

## Controller and agents

There is one **controller** (web UI, script storage, results) and any number of **agents** that generate load. One command runs the controller, the web UI and one agent on your machine and opens the browser:

```bash
sgrinder start
```

Scripts and results are kept in `.sgrinder` in your home folder (change it with `--data-dir`). Only your own machine can reach it, unless you pass `--listen 0.0.0.0:7777`. Agents on other machines can then join too.

- An agent opens a single outgoing WebSocket to the controller's port 7777. Nothing has to be open on the agent's side, so it can sit behind a firewall or NAT.
- Agents send a histogram for every second and the controller merges them, so p95 and p99 stay correct with any number of agents.
- An agent that loses its controller stops its test at once. Load never continues unattended.

The release archives include the web UI. If you build from source, build it once with `cd web && npm ci && VITE_API=http npm run build` and add `--web-dir web/dist`.

### Agents on other servers

Start the controller with `--listen 0.0.0.0:7777`. On a machine close to the system under test, [install sgrinder](../README.md#install-and-start) and start an agent:

```bash
sgrinder agent --controller http://controller.example:7777 --region seoul
```

An agent's region lets you pick agents by location when you create a test. To name an agent, start it with `--name` or `SGRINDER_AGENT_NAME` (default: the host name). To keep it running after you log out, start it with your system's service manager, such as systemd.

Agents receive your scripts and secret values, so the controller gives work only to agents it can trust. An agent is trusted if it shows the controller's **agent key**, or once you approve it on the Agents screen. The agent in `sgrinder start` gets the key by itself. For agents on other machines, either approve each one after it starts, or give both sides the same key:

```bash
openssl rand -hex 32     # set it on both machines before you start sgrinder:
# export SGRINDER_AGENT_KEY=...
```

With `SGRINDER_REQUIRE_APPROVAL=true` on `sgrinder serve`, every new agent waits for approval, even with the key. The key keeps unknown agents out. It is not a login: anyone who can open the web UI can also approve an agent, so keep the port on a network you trust.

All agents on one Linux server share its outgoing ports, by default about 28,000 connections at once to one target address. For more, widen the range: `sudo sysctl -w net.ipv4.ip_local_port_range="1024 65535"`.

### Running the parts separately

```bash
sgrinder serve --listen 0.0.0.0:7777 --data-dir ./data
sgrinder agent --controller http://127.0.0.1:7777 --region seoul --key-file ./data/agent.key
```

| Environment variable | Command | Meaning |
|---|---|---|
| `SGRINDER_LISTEN` | start, serve | Address to listen on (default `127.0.0.1:7777`) |
| `SGRINDER_WEB_DIR` | start, serve | Folder with the built web UI. Default: the `web` folder next to the program. Without either, only the API is served |
| `SGRINDER_DATA_DIR` | start, serve | Where scripts and finished tests are stored. Without it, they are kept in memory only |
| `SGRINDER_AGENT_KEY` | start, serve, agent | Key that lets an agent join without approval. Without it, the controller generates one in `agent.key` in its data folder |
| `SGRINDER_AGENT_KEY_FILE` | serve, agent | Another file to keep the key in, or to read it from |
| `SGRINDER_REQUIRE_APPROVAL` | serve | New agents need approval even with the key |
| `SGRINDER_ALLOWED_HOSTS` | start, serve | Host names the web UI may be opened with, separated by commas. Needed behind a reverse proxy on the same machine |
| `SGRINDER_SECRET_KEY` | serve | Key that encrypts the stored Claude API key. Without it, `data/secret.key` is generated |
| `SGRINDER_CONTROLLER` | agent | Controller address |
| `SGRINDER_REGION`, `SGRINDER_AGENT_NAME` | agent | Region and name |
| `SGRINDER_NO_DISCOVERY` | agent | Refuse nearby-server discovery |

### Moving from Docker

Versions up to 0.3.0 could also run in Docker. To move your scripts, results and settings over, install sgrinder and copy the data folder out of the controller's container. If you already have a `.sgrinder` folder in your home folder, rename it first, because the copy overwrites files with the same name.

```bash
docker ps -a                                     # find the controller, usually sgrinder-controller-1
docker stop $(docker ps -q --filter label=com.docker.compose.project=sgrinder)
docker cp sgrinder-controller-1:/data/. ~/.sgrinder
sgrinder start
```

- The Docker volume is not changed, so you can go back. Delete it only when you no longer need it.
- If you had set `SGRINDER_SECRET_KEY`, set it to the same value for `sgrinder start`. Stored secrets can't be read without it.
- The names `target`, `controller` and `host.docker.internal` only work inside Docker. Use `127.0.0.1` in scripts that contain them. If a script reads `BASE_URL` or `TARGET_URL`, which the compose files used to set, add them under **Settings > Variables and secrets** or set them where the agent starts.

### What the controller does not do yet

It does not monitor the target server, and it cannot update agents. Watch the target with your own monitoring tool, and upgrade and restart the agents when you upgrade the controller. The controller refuses agents that speak a different protocol version, because an older agent could ignore a setting such as a pinned host and send load to the wrong server.

Tests are saved to `data/tests/*.json`. If the controller restarts during a test, that test is recorded as failed. Scheduled tests stay scheduled. If the controller was off at the scheduled time (by more than a minute), the test is recorded as failed instead of running late.

If an agent disconnects, or sends nothing for 30 seconds, the test goes on with the others but ends as failed, because the server got less load than planned. The report keeps the numbers that arrived and names the agent.

The average TPS is the number of counted requests divided by the time they cover: from the first agent's start (or the end of the ignored samples) to the last measurement.

## Scripts (Lua 5.4)

```lua
options = {
  vusers = 50,          -- number of virtual users
  duration = "30s",     -- length of the test
  ramp_up = "5s",       -- start virtual users evenly over this time
  -- iterations = 100,  -- iterations per virtual user (optional)
  -- rate = 500,        -- start run() 500 times per second (vusers = maximum workers)
  -- graceful_stop = "5s", timeout = "30s", insecure = false
}

function init(vu)       -- optional: once per virtual user (log in, for example)
end

function run(vu)        -- required: repeated until the test ends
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

| API | Description |
|---|---|
| `http.get/head/delete(url, opts)` | `opts`: `name`, `headers`, `timeout` (seconds), `discard_body` |
| `http.post/put/patch(url, body, opts)` | Same options |
| `http.request{method=, url=, body=, ...}` | Any method |
| `http.clear_cookies()` | Forgets this virtual user's cookies. Each virtual user keeps the cookies servers set and sends them back, so a login in `init` lasts. A `cookie` header in the script replaces them for that request |
| Response | `status` (0 on failure), `ok`, `body`, `headers`, `size`, `duration_ms`, `error` |
| `check(condition, name, res)` | Counts the pass rate and returns the condition as a boolean. If you pass `res`, a failed check keeps that request and response as a sample |
| `sleep(seconds)` | Waits without blocking a thread |
| `json.encode / json.decode` | JSON conversion. JSON `null` becomes `nil` |
| `json.null` | Sends an explicit `null` |
| `json.array(t)` | Sends an empty table as `[]` instead of `{}` (`json.array()` is an empty array) |
| `url.encode(s)` | Percent-encodes a query value |
| `vu.id`, `vu.iteration` | Virtual user number and current iteration number |
| `param` | The `param` text from the advanced options of a test in the web UI. Empty on the command line |
| `env.NAME` | Read-only variable, set with `-e NAME=value` on the command line, or in the web UI as a global variable, a secret, or an override for one test. `nil` if missing |
| `data.csv(path)`, `data.text`, `data.json` | Reads a file next to the script once and shares it with all virtual users. A CSV row is a table keyed by the header line |

For a data set `d`: `#d` is its size, `d:get(i)` returns one row, `d:random()` a random row, and `d:for_vu(vu)` a fixed row for each virtual user. `d:next()` returns rows in order and splits them between agents so they do not overlap.

```lua
local users = data.csv("resources/users.csv")   -- id,password
function init(vu) vu.user = users:for_vu(vu) end
function run(vu)
  local r = http.post(env.BASE_URL .. "/login", json.encode(vu.user),
    { headers = { authorization = "Bearer " .. env.API_TOKEN } })
  check(r.status == 200, "login ok", r)
end
```

- **Arrival rate** (`rate`, or `--rate 500`): starts N iterations per second even when the server slows down. If every virtual user is busy, the iteration is counted as "could not start" instead of waiting. This avoids coordinated omission.
- **Failure samples:** failed requests keep their request and response headers and the first 4 KB of the body, up to 5 for each request name and error and 200 in total. Secrets and headers such as `authorization` and `cookie` are masked with `••••`.
- **Pinned hosts** (web UI): sends requests for a domain to the IP you choose, like a line in a hosts file, so you can test a staging server without changing DNS. The `Host` header and the TLS certificate check still use the domain. Validation runs use the pin too, and `HTTP_PROXY` settings are ignored for a test with pinned hosts.
- **Automatic stop** (web UI): stops the test when it breaks its goal for error rate or p95 over the last N seconds (default 10, from 3 to 120), and records the reason in the report.

Scripts run without access to the machine. The standard libraries `string`, `table`, `math`, `utf8` and `coroutine` are available, and `os` has only `clock`, `date`, `difftime`, `getenv` and `time`. There is no `io` or `require`: read files with `data`. `os.getenv` hides variables that start with `SGRINDER_`. Code outside `init` and `run` must finish within 2 seconds when the script is loaded.

A request without a name is recorded as its method and URL without the query. Up to 500 names are tracked separately and the rest are grouped as `(other)`, so dynamic URLs do not use up memory.

## Find what made requests slow

**Response time analysis** in the report answers two questions.

- **Where the time went.** Each request is split into DNS lookup, TCP connect, TLS handshake, server response (from sending the request until the response headers arrived, so it includes the way there and back, and the upload of a large request) and body download. The slowest 1% are shown next to the average, with the step that made them slow. `sgrinder run` prints the steps too.
- **When slow requests happened.** A heatmap of response time over the course of the test. Slow requests that an average hides stand out.

How to read the numbers:

- Most requests reuse a connection and have no DNS, TCP or TLS step. The rows of those steps cover only the requests that opened a connection, and say how many they were.
- A request that failed or timed out counts its time in the step where it was stuck. Redirects are part of the request, and their steps are added up.
- Requests sent through a proxy are not split. The report says how many are missing.

## Tutorial

**Start the tutorial** is on the home page (until you have a test), in the help menu and in the AI assistant panel. The assistant takes you through the real pages in 8 steps: agents, script, validation, start, live view and report. The guide text is built in, so it works without a Claude API key. With a key, you can also ask questions along the way.

The tutorial sends its requests to a practice server inside the controller (`/api/practice/products`). Scripts read its address from `env.SGRINDER_PRACTICE_URL`, which each agent sets from the controller address it is connected to. It is for learning, not benchmarking: responses take 20 to 79 ms on purpose, and over 100 requests at once it answers 429.

## Terminal UI

`sgrinder tui` runs a test on this machine and shows it in the terminal. It needs no controller, agent or browser, so it also works over SSH.

```bash
sgrinder tui                                                  # choose from the .lua files here
sgrinder tui login.lua -e BASE_URL=https://staging.example.com # start with this one
```

1. **Set up:** choose a script and change its settings. The values come from the script's `options`, and every `env.NAME` the script reads gets a field. The file itself is never changed. "Practice" runs against a small server that sgrinder starts on this machine.
2. **Run:** requests per second, response times, failed requests and virtual users, updated every second. `s` stops the test.
3. **Report:** summary and goals, a table by request, where the time went, and errors. `w` saves the same JSON as `sgrinder run --out`, `r` runs again.

`l` switches between English and Korean, `?` opens the help and `q` quits. The first language comes from `LC_ALL`, `LC_MESSAGES` or `LANG`, or from `--lang en|ko`.

**AI assistant:** `a` opens it. It explains the report, fills in the settings and writes scripts, using your own Claude API key (Anthropic charges for what you use).

- It has no way to start a test. You check the settings and press Enter yourself.
- It shows a script and the servers in it before saving, and saves only after you agree. When it replaces a file, the old text stays next to it as `.lua.bak`. `Ctrl+Z` takes back a change to the settings.
- The key is stored encrypted in `~/.sgrinder` (or `--data-dir`), together with the key of the web UI, so you enter it once. A web UI that is already running notices a new key after a restart.
- Your question, the names of the scripts, the settings and the results go to Anthropic, and a script when the assistant reads it. Of the values you enter for `env.NAME`, only plain web addresses are sent.
- It is off while a test runs, and its connection is closed before the test starts, so it can't affect the measurement.

Drawing happens once per second on a thread of its own, and the engine never waits for it. We measured about 0.4 ms of CPU time per second. Use `sgrinder run` in scripts and CI.

## Use it in CI

`sgrinder run` ends with an exit code, so a pipeline can stop on a bad result.

```bash
sgrinder run login.lua -q --max-error-rate 0.5 --max-p95 300ms --min-rps 200 --out report.json
```

| Exit code | Meaning |
|---|---|
| 0 | Every goal was met |
| 99 | A goal was missed, or the test sent no request |
| 1 | The test could not run (a script error, or `init` kept failing) |

- The goals are `--max-error-rate` (percent), `--max-p95`, `--max-p99` and `--min-rps`. The error rate is always checked and its default limit is 1%. Turn it off with `--max-error-rate 100`.
- `report.json` holds `passed` and the result of each goal.
- A failed `check` is shown in the report but does not change the exit code.

## AI assistant (Claude)

The assistant at the bottom right of the web UI uses the Claude API. Add your Claude API key in [Settings](http://localhost:7777/settings) to turn it on.

- It can look up tests, agents and scripts, explain live statistics and reports, write and validate scripts, and start and stop tests.
- It receives the screen and test you are looking at, so you can simply ask "What does this result mean?"
- You choose the Claude model in Settings.
- **It cannot send real traffic on its own.** Saving a script (which registers a target), validating a script and starting a test all need your approval. The approval card shows the target server and load size that the controller read from the script itself, and you must confirm that you are allowed to test that server.
- It works on the page you have open. Ask "set the p95 goal to 300 ms" and the field changes in front of you, with an Undo button. Ask where a run got slow and it marks that part of the chart, together with the range the engine measured there. It can't press buttons that send load, save a script or delete anything. It shows you the button and you press it.
- Your API key stays on the controller, encrypted with ChaCha20-Poly1305 in `data/assistant.json`. The browser only ever receives its last 4 characters.
- It speaks up without being asked. It spots sudden errors, slow periods, TPS drops and saturation while a test runs, and the report suggests one next test. This uses fixed rules, so it needs no API key and costs nothing. It works while the web UI is open, and you can turn it off in Settings.
- The controller has no login yet. Anyone who can open the web UI can use the assistant with your key, so only expose it on a network you trust.

## Connect other AI tools (MCP)

Tools such as Claude Code, Claude Desktop and Cursor can use sgrinder through `POST /mcp` (Streamable HTTP). Issue an API token in the MCP section of Settings to turn it on. You can copy the configuration for each client there.

```bash
claude mcp add --transport http sgrinder http://localhost:7777/mcp --header "Authorization: Bearer sgr_..."
```

- It offers the same tools as the assistant: lookups, saving and validating scripts, starting and stopping tests, and nearby-server discovery.
- Actions that send load show an approval card in the web UI and run only after a person approves. If nobody approves within 45 seconds, the client gets an `approval_id` and can ask for the result with `check_approval`. The request is cancelled after 15 minutes.
- Clients using MCP 2026-07-28 (stateless, `server/discover`) and 2025-03-26 to 2025-11-25 (`initialize`) are supported. Tokens are stored only as SHA-256 hashes in `data/mcp.json`.

## Find nearby servers

If you don't know the address of the server to test, an agent can look for it. From the Agents screen, it searches the computer it runs on, or its whole private network, and lists the HTTP servers it finds, each with a starter script that one click turns into a test. It checks common web ports (80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000) at 50 checks per second, then reads the home page, health check and OpenAPI document of the servers that answer. It uses no cloud API, so it works the same on any provider.

- It never puts load on a server: at most 16 small requests per open web port, and at most 10 per second to one computer. If you add the port of a database, it only checks whether the port is open. You choose which server to test.
- It is off by default. Once on, it still shows the range, ports and speed before every scan. For a network it also asks whether you manage it or were allowed to check it. Don't scan public Wi-Fi such as a library, café or school.
- Only private IPv4 ranges (10/8, 172.16/12, 192.168/16) are allowed, up to a /22 at a time. The default is the agent's own /24. The controller and the agent both check this. Only GET requests are sent.
- An agent does not scan while it is running a test. An agent started with `--no-discovery` (`SGRINDER_NO_DISCOVERY=true`) refuses to scan.
- An agent inside a container cannot see the real range by itself. Enter the private range yourself, for example `10.0.1.0/24`.

## Code layout

```
crates/engine      load generation engine (library)
  options.rs       test options and validation
  script.rs        a Lua VM per virtual user; http, check, sleep and json APIs
  runner.rs        ramp-up, per-second statistics, two-step stop (graceful, then hard)
  stats.rs         sharded HDR histogram recorder
  phases.rs        where the time of a request went (DNS, TCP, TLS, wait, receive)
  target.rs        practice HTTP server
crates/controller  controller (`serve`: web UI and API) and agent (`agent`)
  server.rs        API, work distribution, histogram merging
  agent.rs         connects to the controller and runs the engine
  protocol.rs      messages between agents and the controller
  scripts.rs       script storage with revisions
crates/cli         the `sgrinder` command
  tui/             the terminal UI (`tui`); its texts are in tui/locales
web                web UI (React, TypeScript)
```
