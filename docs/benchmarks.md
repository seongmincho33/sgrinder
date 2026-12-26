# Benchmarks

We compared sgrinder with k6, Gatling, JMeter and Locust on 2026-12-18. This page lists the full results, including the ones where sgrinder loses.

## Setup

- One cloud container with 4 cores and 15 GB of memory. The load generator and the target server ran on separate cores (`taskset`).
- Target: a Go `net/http` server that returns 98 bytes of JSON.
- Every tool did the same thing: `GET /`, check for status 200, then an optional pause. Each virtual user kept one connection open. There was no ramp-up.
- Versions: sgrinder commit `f27a022`, k6 1.4.2, Gatling 3.15.1 (JDK 21), JMeter 5.6.3 (non-GUI), Locust 2.48 (`FastHttpUser`).
- Requests per second and latency are what each tool reported about itself. CPU time and peak memory cover the whole process tree.

## Accuracy

The target held each request for 1 to 100 ms, evenly spread, and returned status 500 for exactly 1% of them. The true p99 is therefore about 100 ms. The server also kept its own count. The load generator had 2 cores.

With 400 virtual users:

| Tool | Requests reported | Requests the server received | Error rate | p50 (ms) | p95 (ms) | p99 (ms) | Requests/s vs server |
|---|---|---|---|---|---|---|---|
| sgrinder | 233,531 | 233,531 | 1.000% | 51.30 | 96.32 | 100.35 | -0.02% |
| k6 | 223,807 | 223,807 | 1.000% | 53.27 | 99.00 | 115.16 | -0.3% |
| Locust | 232,079 | 232,079 | 1.000% | 52 | 97 | 100 | -0.1% |
| JMeter | 226,926 | 226,926 | 1.000% | 52 | 97 | 104 | +0.1% |
| Gatling | 231,249 | 231,249 | 1.000% | 52 | 97 | 103 | -3.2% |

- All five tools counted every request and error correctly, here and with 50 virtual users.
- sgrinder's latency was about 0.3 ms above the server's own timing at both 50 and 400 virtual users. Some gap is expected, because the server does not see network and parsing time.
- Locust, JMeter and Gatling report whole milliseconds.
- Gatling's mean throughput includes start-up and shutdown time, which explains most of its gap.

## Maximum throughput

100 virtual users, no pause, 60 seconds, load generator limited to 1 core. Median of 3 runs.

| Tool | Requests/s | p50 (ms) | p95 (ms) | p99 (ms) | Peak memory |
|---|---|---|---|---|---|
| Gatling | **60,819** | 1 | 5 | 11 | 260 MB |
| sgrinder | 24,345 | 4.14 | 5.20 | 6.46 | **26 MB** |
| JMeter | 12,636 | 5 | 12 | 23 | 789 MB |
| k6 | 12,627 | 7.08 | 17.12 | 32.35 | 217 MB |
| Locust | 8,920 | 7 | 11 | 13 | 57 MB |

Gatling produced about 2.5 times as much load per core as sgrinder.

## 2,000 virtual users

1 second pause, 60 seconds, load generator limited to 2 cores. Median of 3 runs.

| Tool | Requests | p50 (ms) | p95 (ms) | p99 (ms) | CPU time | Peak memory |
|---|---|---|---|---|---|---|
| sgrinder | 120,000 | 0.46 | 2.5 | 81 | **13.3 s** | 345 MB |
| Gatling | 120,000 | 0 | 1 | 140 | 18.7 s | 252 MB |
| Locust | 120,000 | 2 | 6 | 180 | 19.4 s | **204 MB** |
| k6 | 119,092 | 1.26 | 37.6 | 132 | 19.9 s | 578 MB |
| JMeter | 117,396 | 0 | 2 | 24 | 28.5 s | 1,129 MB |

p99 is high for most tools because all users start at the same moment and then send in bursts.

## 10,000 virtual users

1 second pause, 60 seconds, load generator limited to 2 cores. One run.

| Tool | Requests/s | p50 (ms) | p95 (ms) | p99 (ms) | CPU time | Peak memory |
|---|---|---|---|---|---|---|
| Gatling | **9,516** | 0 | 9 | 1,165 | **41.6 s** | **429 MB** |
| sgrinder | 9,033 | 0.69 | 31 | 687 | 61.5 s | 1,609 MB |
| k6 | 7,910 | 80.7 | 443 | 806 | 75.4 s | 2,586 MB |
| Locust | 7,661 | 15 | 1,300 | 1,700 | 119.9 s | 445 MB |
| JMeter | 5,628 | 1 | 56 | 401 | 130.7 s | 2,196 MB |

Gatling was the most efficient tool at this size.

## Since then

[#13](https://github.com/seongmincho33/sgrinder/pull/13) changed the memory allocator and Lua garbage collection. In a before-and-after test of sgrinder alone:

| | Before | After |
|---|---|---|
| Requests/s, 100 virtual users, 1 core | 29,300 | 37,700 |
| Peak memory, 10,000 virtual users | 1,613 MB | 739 MB |
| p99, 10,000 virtual users | 858 ms | 14 ms |

The "before" throughput is higher than the 24,345 above because it comes from a different session. Compare numbers only within the same table. The other tools have not been measured again yet.

## Limits

- The load generator and the target shared one machine and used the loopback network. A real network adds latency and variation.
- CPU time for the JVM tools includes start-up and report generation.
- The accuracy and 10,000 user tests ran once.
- We build sgrinder, so treat this as a starting point and measure with your own workload.
