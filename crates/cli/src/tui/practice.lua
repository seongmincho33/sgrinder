-- The practice test of `sgrinder tui`. BASE_URL is the practice server it starts.
options = {
  vusers = 20,
  duration = "20s",
  ramp_up = "5s",
}

function run(vu)
  local home = http.get(env.BASE_URL .. "/?delay_ms=10", { name = "home" })
  check(home.status == 200, "home returns 200")

  local product = http.get(env.BASE_URL .. "/product?delay_ms=12", { name = "product" })
  check(product.status == 200, "product returns 200")

  local order = http.post(env.BASE_URL .. "/orders?delay_ms=30", "{}", { name = "order" })
  check(order.status == 200, "order returns 200")

  sleep(0.05)
end
