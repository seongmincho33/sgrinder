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
