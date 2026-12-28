# Changelog

Changes that users will notice, newest first. Version numbers follow [docs/versioning.md](docs/versioning.md).

Add new lines under "Unreleased", in one of these groups: Added, Changed, Fixed, Removed, Security. Mark a change that can break an existing setup with **Breaking:** and say what to do.

## Unreleased

## 0.4.0 - 2026-12-29

Upgrade the controller and the agents together. Agents from 0.3.0 still connect and run load tests.

### Added

- `sgrinder tui`: choose a script, change its settings, watch the test live and read the report on a screen in the terminal, in English or Korean. It runs on this machine without a controller or a browser, and has a practice test to try it with. See the [guide](docs/guide.md#terminal-ui).
- AI assistant in `sgrinder tui` (press `a`): explains the report, fills in the settings and writes scripts with your own Claude API key, the same one as in the web UI. It can't start a test, asks before saving a script, and is off while a test runs.

### Changed

- "Find nearby servers" lists the HTTP servers it finds, each with a starter script. By default it checks only web ports, no longer those of databases, so scanning a network takes about 45 seconds instead of 80.
- The downloads for Linux and macOS are built with profile-guided optimization, as only the Docker image was before. At maximum load they made about 4 to 10% more requests with the same CPU time than 0.3.0 (Intel Macs not measured). It made no difference on Windows, so that build stays as it is.

### Removed

- **Breaking:** The Security and Connection pages, the map of nearby servers, the count of devices, the view from outside and the check for known flaws (CVE) are gone, with their API routes and the AI tools `get_security_checks` and `get_connection_checks`. sgrinder is a load tester and now does only that. Results of old checks stay in the `security` and `connection` folders of the data folder. Delete them if you don't need them. Finding a nearby server to load test still works, as a simple list.
- **Breaking:** Docker is no longer a way to install or run sgrinder. The Dockerfile, the compose files and new images on `ghcr.io` are gone; images up to 0.3.0 stay where they are. Docker's network cost about 10% of the maximum load, and several agents on one server could report wrong response times. [Install sgrinder directly](README.md#quick-start) instead. To keep your scripts and results, see [Moving from Docker](docs/guide.md#moving-from-docker).

## 0.3.0 - 2026-12-27

Nothing in this release breaks an existing setup. Agents from 0.2.0 still connect and run load tests, but the new checks and measurements need upgraded agents.

### Added

- "Response time analysis" in the report, for finding the bottleneck. It splits requests into DNS lookup, TCP connect, TLS handshake, server response and body download, compares the slowest 1% with the average, and names the step that made them slow. A heatmap shows when slow requests happened. `sgrinder run` prints the steps too, and the AI assistant can read them. Agents need this version to measure the steps; the heatmap works with older agents too.
- Connection page: enter an address and an agent goes there step by step (name, port, encryption, answer, content), shows where it stops and why in plain words, and gives you a question to send to whoever looks after the server. It then tries 20 to 300 times more to see whether the connection is steady, and up to four agents can look at once. It is light, not a load test, and never runs beside one. Agents need this version for it.
- Security page, separate from load tests: name a server and an agent next to it looks for open ports, HTTPS problems, missing web protections and old versions, with how to fix each. It only looks (no passwords, no attacks), asks you to confirm that you manage the server, and never runs during a load test. Agents need this version for it.
- "Seen from outside" on the nearby-servers page: a drawing of your network as the internet sees it, with public and private, static and dynamic addresses explained in plain words. A button finds out your public IP by asking checkip.amazonaws.com. Agents need this version for the button.
- `compose.host-network.yml`: puts Docker agents on a Linux server's own network. In our measurements it gave about 10% more load per core. It also avoids lost connections and wrong response times when several agents run on one server and the target closes every connection. It is optional, and the web UI stays where it is. See the [guide](https://github.com/seongmincho33/sgrinder/blob/v0.3.0/docs/guide.md#agents-on-the-hosts-network-linux).

### Fixed

- The hint in `compose.agent.yml` to set `network_mode: host` didn't work, because Docker refused to start the container.
- Nearby servers: an agent in a container on the host's network took a real network in 172.16.0.0/12, common on cloud servers, for a Docker network.

## 0.2.0 - 2026-12-26

Nothing in this release breaks an existing setup. Agents from 0.1.0 still connect, but they can't count devices until they are upgraded.

### Added

- Known flaws (CVE) on the nearby-servers map: if a server tells its version (nginx, Apache, PHP, Tomcat, Elasticsearch, WordPress), sgrinder compares it with a built-in public list and says what may need an update. Only versions are compared, on your computer. A button fetches the latest list.
- Counting on the nearby-servers page: see how many devices your computer already knows on its network, without sending them anything.

### Changed

- The nearby-servers page now asks two things, in one place: where to look from (your network or inside Docker) and what to do there (count devices, find servers on one computer, or map the network). An agent on your real network is picked before one inside Docker, and counted devices appear on the map too.

## 0.1.0 - 2026-12-26

The first release. What sgrinder can do is in the [README](README.md). The lists below matter only if you built sgrinder from source before this release.

### Known limits

- The web UI has no login. By default only your own machine can open it.
- Finding hidden devices on the network map has not been tested on real macOS and Windows machines.
- The programs are not signed. If you download an archive with a browser instead of the installer, macOS or Windows may warn you.

### Security

- **Breaking:** Lua scripts can no longer start programs or open files directly. `io`, `require`, `package`, `dofile`, `loadfile`, and all of `os` except `clock`, `date`, `difftime`, `getenv` and `time` are gone, and `load` accepts only source text. Read files with `data.csv`, `data.text` or `data.json`.
- `os.getenv` no longer returns variables whose names start with `SGRINDER_`.
- A script whose top-level code runs for more than 2 seconds is refused.
- **Breaking:** an agent gets work only if it shows the controller's agent key or is approved on the Agents page. Before, anyone who could reach the controller could connect as an agent and receive scripts and secret values. `sgrinder start` and `docker compose` share the key by themselves (rebuild the image and restart both services). For other agents, set `SGRINDER_AGENT_KEY` to the same value on both sides, or approve them.
- **Breaking:** the API refuses requests from other web sites. Behind a reverse proxy, pass the original `Host` header. If the controller listens on this machine only, also set `SGRINDER_ALLOWED_HOSTS` to the public host name.

### Added

- Each virtual user keeps the cookies servers set and sends them back, like a browser, so a login lasts. `http.clear_cookies()` forgets them.
- `sgrinder start` runs the controller, the web UI and one agent with one command.
- Installers for Linux, macOS and Windows, and a Windows build.
- Goals for `sgrinder run`: `--max-error-rate`, `--max-p95`, `--max-p99` and `--min-rps`.
- Nearby servers on a map: look at just this computer or the whole private network, see the network layers behind each open port, and get security hints with a way to fix them. Works for agents in Docker too. The scan is gentler than before and never puts load on a server.
- The map shows the network as the agent's computer sees it, including devices without an open port, doors that look blocked and how, and addresses it can't tell anything about.
- Before scanning a network, sgrinder asks whether you manage it or were allowed to check it. The assistant and MCP clients look only at the agent's own computer unless a network is asked for.
- Contribution guide, code of conduct, security policy, and forms for issues and pull requests.

### Changed

- The average TPS covers only the time that was measured. Ignored samples, the wait for the last sample and the time agents need to start no longer lower it, and the report's summary, table and goals use the same number.
- Script errors count against the error-rate goal, in the web UI and in `sgrinder run`. A test whose every iteration failed in the script used to pass.
- **Breaking:** a request that got no response before the test ended now counts as an error (`no response`) once it has waited at least `graceful_stop`. Shorter waits are reported separately as unfinished.
- **Breaking:** the controller and its agents must be upgraded together (agent protocol 2).
- **Breaking:** `sgrinder run` ends with exit code 99 when a goal is missed. By default, an error rate above 1% misses the goal.
- Every virtual user now keeps its own connections and TLS sessions. Before, virtual users shared a pool, so a test with think time opened fewer connections than it had users. Expect as many connections on the server as there are virtual users.
- One core produces about 2.6 times as many requests per second as before, and tests with think time need about half the CPU time. Counts and latency are as accurate as before.
- The Docker image is built with profile-guided optimization, which makes the image build take about twice as long. `--build-arg PGO=0` turns it off. `scripts/build-pgo.sh` does the same outside Docker.
- sgrinder raises its limit of open files at startup as far as the system allows.

### Fixed

- A test that loses an agent ends as failed and names the agent. It used to finish with "all goals met". A frozen agent is noticed after 30 seconds.
- Scheduled tests survive a restart of the controller, and a test that was running is recorded as failed. Both used to disappear.
- A script that never returns can no longer block the controller while it is loaded or validated.
- An automatic stop because of too many errors is no longer shown as "stopped by the user".
- Stopping a test no longer adds a false peak to the TPS chart.
- IP addresses on the Agents page stay on one line in narrow windows.
- Pinned host addresses, the script parameter, stepped ramp-up and the time to first byte now work. They were shown but had no effect.
- The Docker image builds on arm64, for example on a Mac with Apple silicon.
- On Windows, short sleeps and delays no longer stretch to about 15 ms.
- `Authorization` and `Cookie` headers are no longer sent again after a second redirect on another site.
- A script that never waits no longer keeps a test from ending on a machine with one core.
