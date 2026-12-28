# Security policy

## Report a vulnerability

**Please do not open a public issue.** Use GitHub's private form instead:

**[Report a vulnerability](https://github.com/seongmincho33/sgrinder/security/advisories/new)**

You need a GitHub account. Only the maintainers and you can see the report. Any language is fine.

Please include:

- what an attacker could do
- the steps to reproduce it, as small as possible
- the version or commit, and how you run sgrinder (installer or your own build, which commands)

## What happens next

1. A maintainer replies in the private report. sgrinder is maintained in spare time, so this can take several days.
2. If the problem is confirmed, the fix is prepared privately with you.
3. The fix is released together with a public advisory, which credits you unless you prefer otherwise.

Please keep the details private until the fix is out. If you hear nothing for two weeks, open an issue that says only that you are waiting for a reply to a private report.

## Supported versions

sgrinder is at version 0.x. Fixes go into the `main` branch and the latest release only.

## Known limits

These are documented and do not need a private report:

- **The controller has no login.** Anyone who can reach its port can use it, approve agents, and send load through them. Keep it on a network you trust.
- **Scripts can still do some harm.** A script cannot start programs or open files by itself, but it can send requests to any address the agent can reach, and read environment variables whose names do not start with `SGRINDER_`. With `sgrinder run`, it can also read any file you can through `data.csv`, `data.text` and `data.json`. Read a script before you run it.

A way around a protection that does exist is a vulnerability. Examples are sending load through the AI assistant or MCP without approval, an agent that gets scripts or secrets without the agent key or approval, another web site using the API through a visitor's browser, reading a stored secret or API key through the web UI or API, a script that starts a program or opens a file on an agent or the controller, or scanning outside the allowed private ranges.

## Receiving traffic you did not ask for?

sgrinder runs on other people's machines, and the maintainers cannot see or stop their tests. By default its requests carry a `User-Agent` that starts with `sgrinder/`, which you can block. Contact the network the traffic comes from.
