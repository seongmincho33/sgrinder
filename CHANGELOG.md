# Changelog

Changes that users will notice, newest first. Version numbers follow [docs/versioning.md](docs/versioning.md).

Add new lines under "Unreleased", in one of these groups: Added, Changed, Fixed, Removed, Security. Mark a change that can break an existing setup with **Breaking:** and say what to do.

## Unreleased

Nothing has been released yet. The first release will be 0.1.0. What sgrinder can do today is in the [README](README.md).

### Security

- **Breaking:** Lua scripts can no longer start programs or open files directly. `io`, `require`, `package`, `dofile`, `loadfile`, and all of `os` except `clock`, `date`, `difftime`, `getenv` and `time` are gone, and `load` accepts only source text. Read files with `data.csv`, `data.text` or `data.json`.
- `os.getenv` no longer returns variables whose names start with `SGRINDER_`.
- A script whose top-level code runs for more than 2 seconds is refused.

### Changed

- **Breaking:** a request that got no response before the test ended now counts as an error (`no response`) once it has waited at least `graceful_stop`. Shorter waits are reported separately as unfinished.
- **Breaking:** the controller and its agents must be upgraded together (agent protocol 2).
- **Breaking:** `sgrinder run` ends with exit code 99 when a goal is missed. By default, an error rate above 1% misses the goal.

### Fixed

- Pinned host addresses, the script parameter, stepped ramp-up and the time to first byte now work. They were shown but had no effect.
- On Windows, short sleeps and delays no longer stretch to about 15 ms.

### Added

- `sgrinder start` runs the controller, the web UI and one agent with one command.
- Installers for Linux, macOS and Windows, and a Windows build.
- Goals for `sgrinder run`: `--max-error-rate`, `--max-p95`, `--max-p99` and `--min-rps`.
- Contribution guide, code of conduct, security policy, and forms for issues and pull requests.
