/** English text of the glossary. [[id]] / [[id|shown text]] in a body links to another term. Categories and "see also" are in shared/glossary/terms.ts. */
export const TERM_TEXTS = {
  tps: {
    title: 'TPS (transactions per second)',
    summary: 'Requests completed in one second. The most basic measure of how much a server can handle',
    body: `Transactions Per Second: the number of [[request|requests]] that got a complete response within one second. Successes and failures both count.

If adding [[vuser|vusers]] no longer raises TPS and only makes [[mtt|response times]] longer, the server is close to [[saturation|saturation]].

TPS, vusers and response time are tied together by [[littles-law|Little's law]].`,
  },
  'peak-tps': {
    title: 'Peak TPS',
    summary: 'TPS in the best one-second interval of the test',
    body: `The highest [[tps|TPS]] of any [[sampling-interval|sampling interval]].

Average TPS tends to look low because it includes the [[ramp-up|ramp-up]] and the end of the test. Peak TPS shows what the server managed for a moment. It may be a single spike, so check the [[timeline|timeline chart]] to see whether TPS stayed near that level.`,
  },
  mtt: {
    title: 'MTT (average response time)',
    summary: 'Average time from sending a request to receiving the whole response',
    body: `Mean Test Time: the average time from sending one request to receiving the last byte of the response body, in milliseconds (ms).

An average easily hides a few slow requests. [[percentile|Percentiles]], especially [[p95]] and [[p99]], describe the slowness users feel more accurately.

Compared with [[mttfb|MTTFB]], it tells you whether the server was slow to start answering or the response was large and slow to download.`,
  },
  mttfb: {
    title: 'MTTFB (mean time to first byte)',
    summary: 'Average time from sending a request to receiving the first byte of the response',
    body: `Mean Time To First Byte: how long the server takes to receive a request, process it and start answering.

[[mtt|MTT]] minus MTTFB is the time spent downloading the response body.
• Long MTTFB: the server is slow to process (database, external calls, waiting for locks)
• Short MTTFB but long MTT: the response is large or the network is narrow (check [[bandwidth|response bytes]])`,
  },
  percentile: {
    title: 'Percentile',
    summary: 'The value at a given % point when response times are lined up from fastest to slowest',
    body: `Line up 100 requests from fastest to slowest, and the time of the 95th is [[p95]]. It means “95% of requests finished within this time”.

Unlike the [[mtt|average]], percentiles don't hide the slow tail, so response time goals (SLO) are usually set with them. For example, “p95 of 300 ms or less”.

sgrinder computes percentiles by merging [[hdr-histogram|HDR histograms]]. It never averages the percentiles of separate agents, so the result is accurate.`,
  },
  p50: {
    title: 'p50 (median)',
    summary: 'Half of the requests were faster than this and half were slower',
    body: `The 50% [[percentile|percentile]]. It's close to the “usual” response time most users see.

If p50 is much lower than the [[mtt|average]], a few very slow requests are pulling the average up.`,
  },
  p95: {
    title: 'p95',
    summary: '95% of requests finished within this time',
    body: `The 95% [[percentile|percentile]]. One request in 20 was slower than this, so it shows the slow experience real users run into often.

If p95 rises while [[p50|p50]] stays the same as load goes up, a queue is often starting to form somewhere in the server (connection pool, locks, threads).`,
  },
  p99: {
    title: 'p99',
    summary: '99% of requests finished within this time',
    body: `The 99% [[percentile|percentile]]. It shows the very slow requests that happen one time in 100, known as tail latency.

When one page calls several APIs, there's a good chance one of them hits p99, so users feel it more often than you'd expect. Common causes are GC pauses, retries just before a timeout, and cold caches.`,
  },
  stddev: {
    title: 'Standard deviation',
    summary: 'How much response times vary around the average',
    body: `Shows how widely values are spread around the [[mtt|average response time]]. A standard deviation larger than the average means response times are very uneven. In that case, trust [[percentile|percentiles]] rather than the average.`,
  },
  'hdr-histogram': {
    title: 'HDR histogram',
    summary: 'A data structure that collects response times precisely with little memory',
    body: `Instead of storing every response time, it counts how many fall into each of many very narrow ranges. It records from 1 microsecond to 1 hour with 3 significant digits.

Histograms from several [[agent|agents]] can simply be added together, so [[percentile|percentiles]] are still accurate after merging. Averaging percentiles gives wrong values, and sgrinder never does that.`,
  },
  'error-rate': {
    title: 'Error rate',
    summary: 'Share of all requests that failed',
    body: `Failed [[request|requests]] ÷ all requests. There are [[error-kinds|several kinds]] of failure.

In a load test, the moment the error rate stops being 0 matters. A high [[tps|TPS]] means nothing if errors are mixed in. Look at the [[timeline|timeline chart]] together with the number of [[vuser|vusers]] to see when errors began.`,
  },
  'error-kinds': {
    title: 'Error types',
    summary: 'Failures grouped by cause: timeout, connect, http_4xx, http_5xx',
    body: `sgrinder counts failures separately by cause.
• timeout: no response within the [[timeout|request timeout]]. The server is very slow or stuck
• connect: the connection itself failed. The server is down, a connection limit was hit, or a firewall is in the way
• http_4xx: the server says the request is wrong (404, 401, 429 and so on). Often a problem in the script or test data
• http_5xx: an error inside the server (500, 502, 503). Common when it can't take the load

[[script-error|Script errors]] come from the Lua script rather than the server, so they are counted separately.`,
  },
  'script-error': {
    title: 'Script error',
    summary: 'An error while running the Lua script (typo, nil value and so on)',
    body: `An error in the [[script|script]] code, unrelated to what the server answered. For example, using a variable that doesn't exist, or reading an empty response as [[json|JSON]].

The test doesn't stop on an error; only that [[iteration|iteration]] is skipped. Errors seen for the first time appear on screen right away. Running a [[validation|validation]] before you start catches most of them.`,
  },
  check: {
    title: 'check',
    summary: 'A test inside the script that the response is what you expect',
    body: `Written in the script as check(condition, "name"). For example check(res.status == 200, "order placed").

An HTTP 200 can still carry the wrong body. Checks have their own pass rate, so they catch “the response was fast but wrong”. Failed checks are counted separately from the [[error-rate|error rate]].`,
  },
  request: {
    title: 'Request (a “test” in nGrinder)',
    summary: 'One HTTP request sent by the script. Stats are kept per name',
    body: `One call such as http.get or http.post in the script. If you name it with the name option, [[tps|TPS]], [[mtt|response time]] and [[error-rate|errors]] are counted per name. nGrinder called this a “test”.

Without a name, “method + path” is used. If the path contains an ID, as in /users/123, the number of names grows without end, so always set name.`,
  },
  iteration: {
    title: 'Iteration',
    summary: 'One full run of the run() function by a vuser',
    body: `Each [[vuser|vuser]] keeps repeating the script's run() until the test ends. One pass is one iteration, and it can contain several [[request|requests]].

If the [[threshold|stop condition]] is a number of iterations, each vuser runs that many and finishes.`,
  },
  vuser: {
    title: 'vuser (virtual user)',
    summary: 'One simulated user running the script at the same time as the others',
    body: `Imitates one real user by running the script in [[iteration|iterations]]. The number of vusers is “how many people are using it at once”.

Vusers are not the same as TPS. While a vuser waits for a response or pauses for [[think-time|think time]], it sends nothing. See [[littles-law|Little's law]] for how they relate.

Total vusers = number of [[agent|agents]] × vusers per agent. A vuser in sgrinder is an asynchronous task, so one agent easily runs thousands. It combines nGrinder's processes × threads into one number.`,
  },
  'littles-law': {
    title: "Little's law",
    summary: 'Concurrent users = TPS × (response time + think time)',
    body: `A basic formula from queueing theory. In load testing it reads:

Busy [[vuser|vusers]] ≈ [[tps|TPS]] × ([[mtt|response time]] + [[think-time|think time]])

For example, 100 vusers with a 0.1 s response and 0.9 s of think time give about 100 TPS. If you have a TPS target, use it in reverse to find how many vusers you need.

If you add vusers and TPS stays the same, the formula says response time must have grown: the server is at [[saturation|saturation]].`,
  },
  'think-time': {
    title: 'Think time',
    summary: 'A deliberate pause between requests. sleep() in the script',
    body: `Real users take time to look at a page before pressing the next button. Add it in the script with sleep(seconds).

Without think time a vuser fires requests nonstop, so even a few [[vuser|vusers]] produce a high [[tps|TPS]]. Leave it out to measure maximum throughput, and add it to imitate “N real users”. See [[littles-law|Little's law]].`,
  },
  saturation: {
    title: 'Saturation',
    summary: "The point where the server can't process any more and starts to queue",
    body: `The point where adding [[vuser|vusers]] no longer raises [[tps|TPS]] and only makes [[mtt|response time]] and [[p95]] longer. The server's real limit is near here.

[[monitoring|Monitoring the target server]] at this point helps find the bottleneck. CPU at 100% points to computation. If it's slow with CPU to spare, the cause is often waiting: a database, locks or a connection pool.`,
  },
  'ramp-up': {
    title: 'Ramp-up',
    summary: 'Adding vusers in steps instead of all at once',
    body: `If all [[vuser|vusers]] arrive at once, the server can look worse than it is, and it's hard to tell at what load problems began. A ramp-up adds vusers like a staircase.

• Initial vusers: how many to start with (per agent)
• Vusers to add per step: the height of one stair
• Step interval: the length of one stair
• Initial wait: how long to wait before starting the first vusers

Watching how [[tps|TPS]] and [[p95]] change at each step makes the [[saturation|saturation]] point easy to find.

nGrinder ramps processes and threads separately. In sgrinder a vuser is a light asynchronous task, so only the number of vusers goes up.`,
  },
  slo: {
    title: 'Goals (SLO)',
    summary: 'Limits on error rate, response time and throughput the test must meet to pass',
    body: `Service Level Objective: the pass line you set before the test, such as “error rate of 1% or less, [[p95]] of 300 ms or less, average [[tps|TPS]] of 1,000 or more”.

The top of the report and the live page compare these goals with the actual values and show passed, warning or missed. Empty fields are not judged. Older tests without goals use an error rate of 1% or less.

If any [[check]] fails, the result is “Warning” even when all goals are met.`,
  },
  threshold: {
    title: 'Stop condition',
    summary: 'Whether the test ends by time or by number of iterations',
    body: `• Time: ends after the time you set, such as 10m or 1h30m. This is the usual choice.
• Iterations per vuser: ends when each [[vuser|vuser]] has done that many [[iteration|iterations]]. Good for a fixed amount of work, like “create 10,000 orders”.

Either way, requests in progress at the end are only waited for during the [[graceful-stop]].`,
  },
  agent: {
    title: 'Agent',
    summary: 'A machine that generates the load (runs vusers)',
    body: `A program that starts [[vuser|vusers]] and sends requests as told by the [[controller|controller]]. If one isn't enough, spread the load over several.

If the agent itself is overloaded (CPU at 100%, network full), the agent becomes the bottleneck instead of the server and the results are wrong. Always check the [[monitoring|agent monitoring]] during a test.

Only agents approved by an administrator are used. You can group them by [[region|region]].`,
  },
  controller: {
    title: 'Controller',
    summary: 'The server that manages tests and hands out work to agents',
    body: `The server behind this web page. It stores [[script|scripts]]. When a test starts, it sends the script and settings to the [[agent|agents]], then collects their stats into [[timeline|live charts]] and reports.`,
  },
  region: {
    title: 'Region',
    summary: 'A group of agents by location or network',
    body: `For example, with [[agent|agents]] in Seoul and Tokyo, you can choose a region to test “users in Tokyo reaching a server in Seoul” on its own. Leave it empty to use agents in every region.`,
  },
  'target-host': {
    title: 'Pinned host',
    summary: 'A domain whose requests go to an IP you choose',
    body: `Requests for this domain go to the IP you enter, like a line in a hosts file. The Host header and the TLS certificate check still use the domain name.

Use it to test a staging server, or one server behind a load balancer, without changing production DNS.`,
  },
  monitoring: {
    title: 'Monitoring',
    summary: 'CPU, memory and network of the agents recorded during the test',
    body: `Records resource usage of the [[agent|agents]] every [[sampling-interval|sampling interval]].
• CPU: stuck at 100% means computation is the bottleneck
• Memory: a steady climb suggests a leak
• Network: bytes received and sent. At the line's limit, [[mttfb|MTTFB]] stays short while [[mtt|MTT]] grows

sgrinder doesn't monitor the target server yet. Watch its CPU, memory and network with your own monitoring tool during the test.`,
  },
  bandwidth: {
    title: 'Response bytes',
    summary: 'Amount of response data received per second',
    body: `The total size of response bodies divided into seconds. When it gets close to the network's limit, [[mtt|response time]] grows even if the server is fine. The telltale sign is that [[mttfb|MTTFB]] stays short.`,
  },
  'sampling-interval': {
    title: 'Sampling interval',
    summary: 'How many seconds apart stats and monitoring values are collected',
    body: `1 second by default. One point on a chart is one interval, and [[tps|TPS]] and [[percentile|percentiles]] are computed per interval.

For tests that run for hours, 5 to 10 seconds means less data, but short spikes may look flat.`,
  },
  'ignore-samples': {
    title: 'Samples to ignore',
    summary: 'Leaves the first few intervals out of the final stats (warm-up)',
    body: `Early in a test the server is slower than usual: caches are empty, code is being JIT compiled and connection pools are being created. Use this to leave that period out of the report's averages and [[percentile|percentiles]].

For example, 10 with a [[sampling-interval|sampling interval]] of 1 second leaves out the first 10 seconds. The charts still show it.`,
  },
  'safe-distribution': {
    title: 'Start agents one by one (safe distribution)',
    summary: 'Starts agents one after another instead of all at once',
    body: `If several [[agent|agents]] open connections at the same moment, the rush can cause errors that wouldn't happen in real use. When on, agents start in turn a few seconds apart. Combined with a [[ramp-up|ramp-up]], the load rises more smoothly.`,
  },
  'too-many-errors': {
    title: 'Keep going despite errors',
    summary: "Doesn't stop the test automatically even if the error rate is very high",
    body: `By default the test stops when the [[error-rate|error rate]] stays above 50% for more than 10 seconds, so it doesn't keep hitting a server that's already down. Turn this on to reproduce an outage on purpose or watch a recovery.`,
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: 'How long to wait for requests in progress when the test ends',
    body: `When time is up or you press stop, no new [[iteration|iteration]] starts. Requests already sent get this much time, then they are cut off. That way a test always ends, even with an unresponsive server or an endless loop in the script.

The report says so when iterations were cut off. It means the numbers for the last interval may be slightly low.`,
  },
  timeout: {
    title: 'Request timeout',
    summary: "A request counts as failed if there's no response within this time",
    body: `The longest to wait for one request. Beyond it, a [[error-kinds|timeout error]] is counted. Set it to your real client's timeout to measure exactly how often users would see a failure.`,
  },
  param: {
    title: 'param',
    summary: 'A string passed to the script for each test',
    body: `Use it to change a value per test without editing the [[script|script]]. The script reads it from the global variable param. For example, the name of the target environment or a range of product IDs.`,
  },
  insecure: {
    title: 'Skip TLS verification',
    summary: 'Allows HTTPS servers with a self-signed certificate',
    body: `Turn it on when a test server uses HTTPS without a proper certificate. Leave it off for production servers, or you may miss certificate problems.`,
  },
  script: {
    title: 'Script',
    summary: 'Lua code that says what a vuser does',
    body: `Written in [[lua|Lua]] 5.4. The only thing it must have is a run(vu) function.
• options: default number of [[vuser|vusers]], duration and so on
• init(vu): once at the start for each vuser (login and so on)
• run(vu): what to repeat in each [[iteration|iteration]]

Send [[request|requests]] with http.get/post, verify responses with [[check]], and add [[think-time|think time]] with sleep. Every save creates a [[revision|revision]].`,
  },
  lua: {
    title: 'Lua',
    summary: 'A small, fast scripting language used for sgrinder scripts',
    body: `Its simple syntax is easy to learn. Create variables with local, close blocks with end, and join strings with .. .

sgrinder gives each [[vuser|vuser]] its own small Lua runtime, so they don't interfere with each other. Even an endless loop is forced to stop after the [[graceful-stop]].`,
  },
  json: {
    title: 'JSON',
    summary: 'The text data format APIs exchange',
    body: `In a script, json.encode(table) builds a request body and json.decode(res.body) reads a response into a Lua table. If the response isn't JSON, you get a [[script-error|script error]].`,
  },
  validation: {
    title: 'Script validation',
    summary: 'A single trial run of the script with 1 vuser',
    body: `Runs init and run once with 1 [[vuser|vuser]] before you apply load, and shows the requests, response statuses, [[check]] results and print output. It catches [[script-error|script errors]] such as typos and wrong URLs early. It does send real requests to the target server.`,
  },
  revision: {
    title: 'Revision',
    summary: 'A version number added each time a script is saved',
    body: `Goes up with each save: r1, r2, r3 … A test records the revision it started with, so you always know exactly what code it ran, even if the script changes later. You can also open an old revision and restore it.`,
  },
  resource: {
    title: 'Resource',
    summary: 'A file used along with a script (such as a CSV list of accounts)',
    body: `A CSV, JSON or other file uploaded to the same folder as the [[script|script]]. For example, keep login accounts in users.csv and have each [[vuser|vuser]] use a different one.`,
  },
  schedule: {
    title: 'Scheduled run',
    summary: 'Starts a test automatically at a set time',
    body: `For running when nobody is around, such as early morning, or when traffic is low. Scheduled tests show under the “Scheduled” filter in the list and can be canceled before they start. If there aren't enough [[agent|agents]] at the start time, the test is marked as failed.`,
  },
  timeline: {
    title: 'Timeline chart',
    summary: 'TPS, response time, errors and vusers over time',
    body: `The horizontal axis is time since the test started, and one point is one [[sampling-interval|sampling interval]]. The cursors on all charts move together, so you can compare [[tps|TPS]], [[p95]], errors and [[vuser|vusers]] at the same moment.

Drag to zoom in and double-click to see everything. “View as table” shows the raw numbers.`,
  },
  'env-var': {
    title: 'Environment variable (env)',
    summary: 'A value kept outside the script and read like env.BASE_URL',
    body: `A value kept on the settings page instead of in the script. The script reads it as \`env.NAME\`.

Put values that differ between staging and production here, such as the target server's address (BASE_URL). Then the same [[script|script]] runs against another server without changes. Each test can override it with the same name.

Mark tokens and passwords as a [[secret|secret]].`,
  },
  secret: {
    title: 'Secret',
    summary: 'A variable to hide, like a token or password. Stored encrypted and masked in results',
    body: `An [[env-var|environment variable]] that must not show up on screen or in results.

It is stored encrypted on the controller, and the screen shows only its last two characters. It is sent to [[agent|agents]] only when a test starts, and if the value appears in a [[error-sample|failed request sample]] or [[script-error|script error]] it is replaced with ••••. Headers such as Authorization and Cookie are always masked.`,
  },
  'data-file': {
    title: 'Data file (CSV)',
    summary: 'A file that gives each vuser different values, such as a list of accounts',
    body: `Read a CSV file uploaded next to the script with \`data.csv("users.csv")\`. The first line holds the column names.

- \`users:for_vu(vu)\`: a fixed row for each vuser (vuser 1 gets row 1). For things that must not overlap, like login accounts
- \`users:next()\`: the next row on each call. Shared out between [[agent|agents]], so rows don't overlap
- \`users:random()\`: any row

The file is read once per process and shared by all vusers. It is pinned to its [[revision|revision]] when the test is saved, so changing the file later doesn't affect finished tests.`,
  },
  'load-model': {
    title: 'Load model',
    summary: 'Whether to fix the number of concurrent users or the requests per second',
    body: `Fixed concurrent users (closed model): N [[vuser|vusers]] each start their next [[iteration|iteration]] as soon as the last one ends. If the server slows down, less is sent automatically. It fits “What if 1,000 people use it at once?”.

Fixed requests per second ([[arrival-rate|arrival rate]], open model): starts the set number of iterations every second no matter how slow the server gets. It fits throughput goals like “Can it take 500 per second?”, and avoids the illusion of results looking better because the server slowed down ([[coordinated-omission|coordinated omission]]).`,
  },
  'arrival-rate': {
    title: 'Arrival rate (iterations started per second)',
    summary: 'How many times per second the scenario starts, regardless of server speed',
    body: `The value set under “Requests per second” in the [[load-model|load model]]. One run() in the script is one iteration, so with 2 requests in run() the actual number of requests is double.

[[vuser|Vusers]] are the (maximum) workers that run these iterations. Estimate how many you need with [[littles-law|Little's law]]: iterations per second × seconds per iteration. At 0.5 s per iteration and 200 per second that's 100, or about 150 with some headroom.

Iterations that couldn't start because every worker was busy are counted as [[dropped-iterations|dropped iterations]].`,
  },
  'dropped-iterations': {
    title: 'Dropped iterations',
    summary: "Iterations that couldn't start in an arrival rate test because no vuser was free",
    body: `The number of iterations in an [[arrival-rate|arrival rate]] test that couldn't start because no [[vuser|vuser]] was idle at the scheduled moment.

They are dropped rather than queued and sent late, because the response time of a late request hides how long it really waited ([[coordinated-omission|coordinated omission]]).

If this isn't 0, not all of the target load was sent. Add vusers or [[agent|agents]]. If it happened because the server slowed down, that is itself a result.`,
  },
  'coordinated-omission': {
    title: 'Coordinated omission',
    summary: 'When the server slows down fewer requests are sent, so the slow time goes missing from the stats',
    body: `In a test with a fixed number of [[vuser|vusers]], if the server freezes for a second, the vusers can't send new requests for that second either. The waiting time of requests that “should have been sent” is missing from the stats, so tail latency such as [[p99]] looks better than it is.

If you want to know what users experience “at N requests per second”, use the [[arrival-rate|arrival rate]] model. There, sgrinder doesn't queue late requests but counts them as [[dropped-iterations|dropped iterations]].`,
  },
  'auto-stop': {
    title: 'Auto-stop when a goal is missed',
    summary: 'Stops the test if the error rate or p95 keeps missing its goal',
    body: `The controller stops the test when the [[error-rate|error rate]] or [[p95]] over the last N seconds misses its [[slo|goal]]. It looks at the whole window (at least 20 requests) so that one or two outliers don't stop the test.

It's a safety net against taking down a production server by mistake, and saves waiting for a test that has already failed. The minimum average TPS isn't used, because it is naturally low during the [[ramp-up|ramp-up]].`,
  },
  baseline: {
    title: 'Baseline run',
    summary: 'The run that other runs of the same script are compared with',
    body: `Set a result from before tuning or a release as the baseline, and reports of other tests with the same [[script|script]] show the change against it. Each script can have one.

Without one, a run is compared with the one just before it. To see several runs side by side, choose 2 to 4 in the test list and click “Compare”.`,
  },
  'error-sample': {
    title: 'Failed request sample',
    summary: 'Keeps a few failed requests and their response bodies for each kind of error',
    body: `“HTTP 500, 3,000 times” doesn't tell you the cause. For each request name and kind of error, sgrinder keeps the headers and bodies (up to 4 KB) of the first 5 requests and responses, up to 200 in total.

If you pass the response to [[check]] as well (\`check(ok, "name", res)\`), responses with status 200 but wrong content are kept too.

Authorization and Cookie headers and [[secret|secrets]] are masked. “Copy as curl” lets you send the same request again from a terminal.`,
  },
  'agent-saturation': {
    title: 'Agent saturation',
    summary: "The load generator's CPU is at its limit, so measurements can't be trusted",
    body: `When an [[agent|agent]]'s CPU goes over 90%, it can't send requests on time and records responses late. Response times then look long even though the server isn't to blame.

Add agents or lower the [[vuser|vusers]] per agent. The live page and the report show a warning.`,
  },
  cidr: {
    title: 'Range (CIDR)',
    summary: 'A way to write an address range. 10.0.1.0/24 is the 256 addresses from 10.0.1.0 to 10.0.1.255',
    body: `Writes a range of IP addresses as “first address/prefix length”. The larger the number after the slash, the smaller the range. /24 is 256 addresses and /22 is 1,024.

The [[discovery|nearby server scan]] only covers private ranges (10.x, 172.16–31.x, 192.168.x) no larger than /22. VPC subnets on AWS, GCP and NCP usually use these private ranges too.`,
  },
  discovery: {
    title: 'Nearby server scan',
    summary: 'An agent finds HTTP servers on the same private network and suggests test targets and scripts',
    body: `An [[agent|agent]] slowly probes web ports (80, 443, 8080 and so on) and a few database ports on its own network [[cidr|range]] at about 50 per second, and reads the home page, health check (/health and so on) and [[openapi|OpenAPI document]] of servers that answer. It doesn't use cloud APIs, so it works the same on AWS, GCP, NCP or anywhere else.

Security tools may see port probes as an attack, so it is off by default, and even when on it asks you to confirm the range for each scan. Only test servers you have permission to load test, even if the scan found them.`,
  },
  'ip-address': {
    title: 'IP address',
    summary: 'The number that says which computer on a network to talk to',
    body: `Every computer on a network has an address, such as 192.168.0.23. Think of it as the address of a building: a request first has to find the right one.

Addresses starting with 10, 172.16–31 or 192.168 are private: they only work inside your own network. 127.0.0.1 always means “this computer itself”.`,
  },
  port: {
    title: 'port',
    summary: 'A numbered door of a computer. Each server program waits behind its own',
    body: `One computer can run many servers. The port number, from 1 to 65535, says which one a request is for. If the [[ip-address|IP address]] is the building, the port is the door.

Web servers usually use 80 (HTTP) and 443 (HTTPS), and development servers 3000, 5000 or 8080. A port is “open” when a program is listening on it. Doors that nobody needs from outside are best kept closed with a [[firewall|firewall]].`,
  },
  tls: {
    title: 'Encryption (TLS)',
    summary: 'Seals the conversation so that nobody on the way can read it. The s in https',
    body: `Without TLS a request travels like a postcard: anyone on the way can read it, passwords included. With TLS it travels in a sealed envelope. Addresses starting with https:// use it.

Setting up TLS costs the server a little work for every new connection, so it also shows in a load test.`,
  },
  firewall: {
    title: 'Firewall',
    summary: 'A guard that decides who may knock on which door',
    body: `Lets connections through or blocks them by address and [[port|port]]. Your computer and your router have one, and in the cloud it is often called a security group.

Open only what others need, for example 443 of a web server. Keep databases and management pages reachable only from the servers that use them.`,
  },
  openapi: {
    title: 'OpenAPI (Swagger) document',
    summary: "A JSON document listing a server's APIs and their input formats",
    body: `API documentation generated automatically by frameworks such as Spring with springdoc (/v3/api-docs) or FastAPI (/openapi.json). The [[discovery|nearby server scan]] picks GET endpoints that need no input from this document to build a suggested script.`,
  },
}
