export const BASIC_SCRIPT = `-- 기본 예제. 먼저 내장 대상 서버를 띄우세요:
--   sgrinder target --listen 127.0.0.1:8080

options = {
  vusers = 50,
  duration = "30s",
  ramp_up = "5s",
}

local BASE = os.getenv("BASE_URL") or "http://127.0.0.1:8080"

function init(vu)
  -- vuser마다 첫 반복 전에 한 번 (로그인 등)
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

export const MAX_RPS_SCRIPT = `-- 대기 없이 최대 처리량 측정
options = {
  vusers = 200,
  duration = "1m",
}

function run(vu)
  local res = http.get("http://127.0.0.1:8080/", { name = "home", discard_body = true })
  check(res.ok, "ok")
end
`
