#!/usr/bin/env bash
# Checks an installed sgrinder the way a new user would use it: `start` must serve the
# web UI and connect an agent, and a short test must pass.
# Usage: scripts/smoke.sh <path of the program>
set -euo pipefail
sgrinder=$1
data=$(mktemp -d)
pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT

"$sgrinder" start --no-open --listen 127.0.0.1:7791 --data-dir "$data" & pids+=($!)
"$sgrinder" target --listen 127.0.0.1:7792 & pids+=($!)
for i in $(seq 60); do
  if curl -fs http://127.0.0.1:7791/api/agents | grep -q '"region":"default"'; then break; fi
  if [ "$i" = 60 ]; then echo "no agent connected" >&2; exit 1; fi
  sleep 0.5
done
curl -fs http://127.0.0.1:7791/ | grep -q '<div id="root">'
echo 'function run() http.get("http://127.0.0.1:7792/?delay_ms=5") end' > "$data/smoke.lua"
# 10 users and 5 ms responses allow at most 2,000 requests per second. Coarse Windows timers
# (15.6 ms) would allow only about 640.
"$sgrinder" run "$data/smoke.lua" -u 10 -d 3s -q --min-rps 900
echo "smoke test passed"
