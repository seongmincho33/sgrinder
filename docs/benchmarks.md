# Benchmarks

This page has three sets of results. Do not compare numbers between them, because the machine sessions, networks and sgrinder versions differ.

- [December 27, 2026](#docker-networks-december-27-2026): what Docker's network costs a load agent
- [December 26, 2026](#sgrinder-and-gatling-december-26-2026): sgrinder after its engine was rewritten, against Gatling
- [December 18, 2026](#five-tools-december-18-2026): an older sgrinder against k6, Gatling, JMeter and Locust

We build sgrinder, so treat these results as a starting point and measure with your own workload.

## sgrinder and Gatling, December 26, 2026

### How we measured

- One cloud container with 4 cores. The load generator and a Go `net/http` target server ran on separate cores.
- sgrinder commit `2d35631`, built with `scripts/build-pgo.sh`. Gatling 3.15.1 on JDK 21.
- Every virtual user had its own connection in both tools. We checked this by counting connections on the server.
- CPU time and peak memory cover the whole process tree.

### Accuracy

The target held each request for 1 to 100 ms and returned status 500 for 1% of them, while keeping its own records. 30 seconds, load generator limited to 2 cores, 400 virtual users:

| | Requests reported | Requests the server received | p50 (ms) | p95 (ms) | p99 (ms) | CPU time |
|---|---|---|---|---|---|---|
| Server's own timing | | | 51.01 | 96.01 | 100.01 | |
| sgrinder | 234,231 | 234,231 | 51.20 | 96.19 | 100.22 | **9.7 s** |
| Gatling | 231,938 | 231,938 | 52 | 97 | 101 | 25.8 s |

Both tools also counted every error correctly. Gatling reports whole milliseconds, and the requests per second it reports are about 3% low because start-up and shutdown time are included.

### Maximum throughput

100 virtual users, no pause, load generator limited to 1 core. After a 40 second warm-up for Gatling, the tools took turns in random order for 1.5 seconds each, 110 times. The server counted the requests.

| | Requests/s (median) | Compared with Gatling |
|---|---|---|
| Gatling | 76,613 | 1 |
| sgrinder | 75,361 | 0.985 (95% interval 0.970 to 1.006) |

This is a tie. In separate 60 second runs, sgrinder reported 72,668 and Gatling 53,017 requests per second (median of 3), but those runs include the time the JVM needs to warm up. In the same runs, peak memory was 22 MB for sgrinder and 267 MB for Gatling.

### 2,000 virtual users

1 second pause, 60 seconds, load generator limited to 2 cores. Median of 3 runs.

| | Requests | p50 (ms) | p95 (ms) | p99 (ms) | CPU time | Peak memory |
|---|---|---|---|---|---|---|
| sgrinder | 120,000 | 0.44 | 1.51 | 38.88 | **5.6 s** | **141 MB** |
| Gatling | 120,000 | 0 | 1 | 193 | 19.3 s | 244 MB |

p99 is high because all users start at the same moment and then send in bursts.

### 10,000 virtual users

1 second pause, 60 seconds, load generator limited to 2 cores. Both runs are shown.

| | Requests/s | p50 (ms) | p95 (ms) | p99 (ms) | CPU time | Peak memory |
|---|---|---|---|---|---|---|
| sgrinder | 9,749 and 9,766 | 0.43 to 0.50 | 1.6 to 2.1 | 22 to 33 | **25.5 s and 24.5 s** | 594 MB and 593 MB |
| Gatling | 9,516 and 9,372 | 0 | 2 to 4 | 1,223 to 1,225 | 41.1 s and 40.7 s | **415 MB and 357 MB** |

Gatling needs less memory here because every sgrinder virtual user has its own Lua environment.

### Limits

- The load generator and the target shared one machine and used the loopback network. A real network adds latency and variation.
- HTTPS and proxy performance were not measured.
- CPU time for Gatling includes JVM start-up and report generation.
- A plain `cargo build --release` gives about 10% less maximum throughput than the build measured here.

## Docker networks, December 27, 2026

sgrinder no longer comes as a Docker image. These results are part of the reason, and they matter if you put sgrinder in a container yourself.

### How we measured

- One cloud container with 4 cores and Docker 29.10. The load machine and the target machine were separate network namespaces of one Linux 6.18 kernel, joined by a virtual cable, so every request left the Docker host.
- sgrinder commit `6d9b02c`, built with `scripts/build-pgo.sh`. The same file ran in all four ways, on core 0. The network work of the load machine was steered to core 0 too. The Go `net/http` target had the other 3 cores, which were about half idle.
- *Docker's network* had the range of outgoing ports widened to 1024 to 65535, *host network* used `--network host`. *Same server* ran without a container on a machine where Docker is installed. *No Docker* had no address translation or connection tracking at all.

### Maximum throughput

100 virtual users that keep their connections. The four took turns in random order for 1.35 seconds each, 40 times. The target counted the requests.

| | Requests/s (median) | Compared with host network (95% interval) |
|---|---|---|
| Docker's network | 42,609 | 0.903 (0.897 to 0.908) |
| Host network | 47,468 | 1 |
| Same server, no container | 48,060 | 1.010 (1.006 to 1.018) |
| No Docker | 49,623 | 1.046 (1.039 to 1.055) |

### Response times at a fixed rate

Median of 2 runs of 8 seconds. Reported and received requests were equal and there were no errors.

| | 5,000/s: p50 / p95 / p99 (ms) | 20,000/s: p50 / p95 / p99 (ms) |
|---|---|---|
| Docker's network | 0.21 / 0.35 / 0.45 | 0.54 / 0.95 / 1.42 |
| Host network | 0.20 / 0.35 / 0.45 | 0.48 / 0.85 / 1.07 |
| Same server, no container | 0.21 / 0.35 / 0.44 | 0.51 / 0.89 / 1.11 |
| No Docker | 0.19 / 0.31 / 0.40 | 0.49 / 0.87 / 1.12 |

### A new connection for every request

The target closed the connection after each answer. 20 second runs with 100 virtual users in total on core 0. The two-agent runs were done twice, in both orders.

| | Requests/s, all agents | p99 (ms) | Longest (ms) |
|---|---|---|---|
| Docker's network, 1 agent | 11,894 | 10 | 35 |
| Docker's network, 2 agents | **6,335 and 4,453, falling during the run** | **up to 1,020** | **10,002** |
| Host network, 2 agents | 13,516 and 13,528 | 12 to 18 | 28 |

Two agents on Docker's network also got 3 requests without an answer. The target was not the cause, because it served the host network runs without a delay. The kernel sent lost connection attempts again after 1 second or more. We think the agents' connections collide in Docker's address translation, which remembers closed connections for a while. We did not trace it further.

### Limits

- A virtual cable is not a real network card, so the size of the difference will vary on real hardware.
- Docker Desktop on a Mac or Windows was not measured. HTTPS was not measured.

## Five tools, December 18, 2026

**Correction:** an earlier version of this page said that every virtual user kept its own connection. That was wrong for sgrinder. Commit `f27a022` shared connections between virtual users and could open fewer of them than there were users. The CPU and memory results for sgrinder with 2,000 and 10,000 virtual users were therefore not measured under the same conditions as the other tools. Current versions open one connection for each virtual user.

### How we measured the five tools

- One cloud container with 4 cores and 15 GB of memory. The load generator and the target server ran on separate cores (`taskset`).
- Target: a Go `net/http` server that returns 98 bytes of JSON.
- Every tool did the same thing: `GET /`, check for status 200, then an optional pause. There was no ramp-up. sgrinder shared connections between virtual users at that time, see the note above.
- Versions: sgrinder commit `f27a022`, k6 1.4.2, Gatling 3.15.1 (JDK 21), JMeter 5.6.3 (non-GUI), Locust 2.48 (`FastHttpUser`).
- Requests per second and latency are what each tool reported about itself. CPU time and peak memory cover the whole process tree.

### Accuracy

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

### Maximum throughput

100 virtual users, no pause, 60 seconds, load generator limited to 1 core. Median of 3 runs.

| Tool | Requests/s | p50 (ms) | p95 (ms) | p99 (ms) | Peak memory |
|---|---|---|---|---|---|
| Gatling | **60,819** | 1 | 5 | 11 | 260 MB |
| sgrinder | 24,345 | 4.14 | 5.20 | 6.46 | **26 MB** |
| JMeter | 12,636 | 5 | 12 | 23 | 789 MB |
| k6 | 12,627 | 7.08 | 17.12 | 32.35 | 217 MB |
| Locust | 8,920 | 7 | 11 | 13 | 57 MB |

Gatling produced about 2.5 times as much load per core as sgrinder.

### 2,000 virtual users

1 second pause, 60 seconds, load generator limited to 2 cores. Median of 3 runs.

| Tool | Requests | p50 (ms) | p95 (ms) | p99 (ms) | CPU time | Peak memory |
|---|---|---|---|---|---|---|
| sgrinder | 120,000 | 0.46 | 2.5 | 81 | 13.3 s | 345 MB |
| Gatling | 120,000 | 0 | 1 | 140 | 18.7 s | 252 MB |
| Locust | 120,000 | 2 | 6 | 180 | 19.4 s | **204 MB** |
| k6 | 119,092 | 1.26 | 37.6 | 132 | 19.9 s | 578 MB |
| JMeter | 117,396 | 0 | 2 | 24 | 28.5 s | 1,129 MB |

p99 is high for most tools because all users start at the same moment and then send in bursts.

### 10,000 virtual users

1 second pause, 60 seconds, load generator limited to 2 cores. One run.

| Tool | Requests/s | p50 (ms) | p95 (ms) | p99 (ms) | CPU time | Peak memory |
|---|---|---|---|---|---|---|
| Gatling | **9,516** | 0 | 9 | 1,165 | **41.6 s** | **429 MB** |
| sgrinder | 9,033 | 0.69 | 31 | 687 | 61.5 s | 1,609 MB |
| k6 | 7,910 | 80.7 | 443 | 806 | 75.4 s | 2,586 MB |
| Locust | 7,661 | 15 | 1,300 | 1,700 | 119.9 s | 445 MB |
| JMeter | 5,628 | 1 | 56 | 401 | 130.7 s | 2,196 MB |

Gatling was the most efficient tool at this size.

### Limits

- The load generator and the target shared one machine and used the loopback network.
- CPU time for the JVM tools includes start-up and report generation.
- The accuracy and 10,000 user tests ran once.
