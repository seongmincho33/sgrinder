-- Throughput benchmark: no think time, response bodies discarded.
options = { vusers = 200, duration = "15s" }

local URL = os.getenv("TARGET_URL") or "http://127.0.0.1:8080/"

function run(vu)
  http.get(URL, { name = "get", discard_body = true })
end
