-- Basic example. Start the built-in target server first:
--   sgrinder target --listen 127.0.0.1:8080
-- then run:
--   sgrinder run examples/basic.lua

options = {
  vusers = 50,
  duration = "20s",
  ramp_up = "5s",
}

local BASE = os.getenv("BASE_URL") or "http://127.0.0.1:8080"

function init(vu)
  -- Runs once per vuser before the first iteration (e.g. log in here).
end

function run(vu)
  local res = http.get(BASE .. "/?delay_ms=10", { name = "home" })
  check(res.status == 200, "home returns 200")

  local body = json.encode({ user = vu.id, iteration = vu.iteration })
  local res2 = http.post(BASE .. "/orders", body, {
    name = "create order",
    headers = { ["content-type"] = "application/json" },
  })
  local data = json.decode(res2.body)
  check(data.user == vu.id, "order echoes user")

  sleep(0.1)
end
