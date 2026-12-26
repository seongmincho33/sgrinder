export const BASIC_SCRIPT = `-- Basic example. Start the built-in target server first:
--   sgrinder target --listen 127.0.0.1:8080

options = {
  vusers = 50,
  duration = "30s",
  ramp_up = "5s",
}

-- BASE_URL from Settings > Variables and secrets (local target server if unset)
local BASE = env.BASE_URL or "http://127.0.0.1:8080"

function init(vu)
  -- runs once per vuser before its first iteration (login and so on)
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
`

export const MAX_RPS_SCRIPT = `-- Measures maximum throughput with no pauses
options = {
  vusers = 200,
  duration = "1m",
}

function run(vu)
  local res = http.get("http://127.0.0.1:8080/", { name = "home", discard_body = true })
  check(res.ok, "ok")
end
`

export const LOGIN_SCRIPT = `-- Logs in, then lists products. Each vuser uses its own account from resources/users.csv
options = {
  vusers = 20,
  duration = "2m",
}

local BASE = env.BASE_URL or "http://127.0.0.1:8080"
local users = data.csv("resources/users.csv")

function init(vu)
  vu.user = users:for_vu(vu)
end

function run(vu)
  local res = http.post(BASE .. "/login",
    json.encode({ id = vu.user.id, password = vu.user.password }), { name = "login" })
  check(res.status == 200, "login ok", res)
  local list = http.get(BASE .. "/products?delay_ms=20", { name = "products" })
  check(list.ok, "products ok")
  sleep(0.5)
end
`

export const USERS_CSV = `id,password
user1,pass1
user2,pass2
user3,pass3
`
