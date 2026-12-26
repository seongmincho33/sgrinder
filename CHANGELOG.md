# Changelog

Changes that users will notice, newest first. Version numbers follow [docs/versioning.md](docs/versioning.md).

Add new lines under "Unreleased", in one of these groups: Added, Changed, Fixed, Removed, Security. Mark a change that can break an existing setup with **Breaking:** and say what to do.

## Unreleased

Nothing has been released yet. The first release will be 0.1.0. What sgrinder can do today is in the [README](README.md).

### Security

- **Breaking:** Lua scripts can no longer start programs or open files directly. `io`, `require`, `package`, `dofile`, `loadfile`, and all of `os` except `clock`, `date`, `difftime`, `getenv` and `time` are gone, and `load` accepts only source text. Read files with `data.csv`, `data.text` or `data.json`.
- `os.getenv` no longer returns variables whose names start with `SGRINDER_`.
- A script whose top-level code runs for more than 2 seconds is refused.

### Added

- Nearby servers on a map: look at just this computer or the whole private network, see the network layers behind each open port, and get security hints with a way to fix them. Works for agents in Docker too. The scan is gentler than before and never puts load on a server.
- Contribution guide, code of conduct, security policy, and forms for issues and pull requests.

### Changed

- Every virtual user now keeps its own connections and TLS sessions. Before, virtual users shared a pool, so a test with think time opened fewer connections than it had users. Expect as many connections on the server as there are virtual users.
- One core produces about 2.6 times as many requests per second as before, and tests with think time need about half the CPU time. Counts and latency are as accurate as before.
- The Docker image is built with profile-guided optimization, which makes the image build take about twice as long. `--build-arg PGO=0` turns it off. `scripts/build-pgo.sh` does the same outside Docker.
- sgrinder raises its limit of open files at startup as far as the system allows.

### Fixed

- `Authorization` and `Cookie` headers are no longer sent again after a second redirect on another site.
- A script that never waits no longer keeps a test from ending on a machine with one core.
