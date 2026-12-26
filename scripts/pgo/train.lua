-- Typical scripts in miniature. scripts/build-pgo.sh runs this to learn which code paths
-- matter; it is not a benchmark. Keep it varied: whatever is missing here is compiled as
-- if it hardly ever ran.
options = { vusers = 64, duration = "15s" }

local BASE = os.getenv("TARGET_URL")

function run(vu)
  -- Plain page views make up most of the traffic.
  for i = 1, 6 do
    local res = http.get(BASE .. "/", { name = "home" })
    check(res.status == 200, "home is 200")
  end
  check(http.get(BASE .. "/list?size=4000").size == 4000, "list has 4000 bytes")

  -- A JSON API call with a token taken from an earlier response.
  local token = "t-" .. vu.id .. "-" .. vu.iteration
  local res = http.post(BASE .. "/orders", json.encode({ user = vu.id, items = { 1, 2, 3 } }), {
    name = "order",
    headers = { ["Content-Type"] = "application/json", Authorization = "Bearer " .. token },
  })
  if check(res.ok, "order accepted", res) then
    check(json.decode(res.body).user == vu.id, "order belongs to the user")
  end

  -- URLs that differ every time, errors, and waiting.
  http.get(BASE .. "/item/" .. vu.iteration .. "?q=" .. url.encode("a b"), { name = "item" })
  if vu.iteration % 20 == 0 then
    check(http.get(BASE .. "/missing?status=404", { name = "missing" }).status == 404, "404")
    sleep(0.005)
  end
end
