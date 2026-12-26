import type { TermTexts } from '../../types'

export const terms: TermTexts = {
  tps: {
    title: 'TPS（每秒事务数）',
    summary: '一秒内完成的请求数。衡量服务器处理能力的最基本指标',
    body: `Transactions Per Second：一秒内收到完整响应的[[request|请求]]数量。成功和失败都计算在内。

如果增加 [[vuser|vuser]] 后 TPS 不再上升，只有[[mtt|响应时间]]变长，说明服务器接近[[saturation|饱和]]。

TPS、vuser 和响应时间由[[littles-law|利特尔法则]]联系在一起。`,
  },
  'peak-tps': {
    title: '峰值 TPS',
    summary: '测试中表现最好的一秒的 TPS',
    body: `所有[[sampling-interval|采样区间]]中最高的 [[tps|TPS]]。

平均 TPS 包含[[ramp-up|逐步加压]]阶段和测试末尾，往往偏低。峰值 TPS 显示服务器一瞬间能达到的水平。它可能只是一个尖峰，请查看[[timeline|时间线图表]]，确认 TPS 是否保持在该水平附近。`,
  },
  mtt: {
    title: 'MTT（平均响应时间）',
    summary: '从发送请求到收到完整响应的平均时间',
    body: `Mean Test Time：从发送一个请求到收到响应正文最后一个字节的平均时间，单位为毫秒 (ms)。

平均值容易掩盖少数很慢的请求。[[percentile|百分位数]]，尤其是 [[p95]] 和 [[p99]]，能更准确地反映用户感受到的慢。

与 [[mttfb|MTTFB]] 对比，可以判断是服务器开始响应慢，还是响应太大导致下载慢。`,
  },
  mttfb: {
    title: 'MTTFB（平均首字节时间）',
    summary: '从发送请求到收到响应第一个字节的平均时间',
    body: `Mean Time To First Byte：服务器接收请求、处理并开始响应所需的时间。

[[mtt|MTT]] 减去 MTTFB 就是下载响应正文所花的时间。
• MTTFB 长：服务器处理慢（数据库、外部调用、等待锁）
• MTTFB 短但 MTT 长：响应较大或网络带宽不足（查看[[bandwidth|响应字节]]）`,
  },
  percentile: {
    title: '百分位数',
    summary: '将响应时间从快到慢排列后，位于某个百分比位置的值',
    body: `把 100 个请求从快到慢排列，第 95 个的时间就是 [[p95]]，意思是“95% 的请求在此时间内完成”。

与[[mtt|平均值]]不同，百分位数不会掩盖慢的那一端，因此响应时间目标 (SLO) 通常用它来设定，例如“p95 不超过 300 ms”。

sgrinder 通过合并 [[hdr-histogram|HDR 直方图]]来计算百分位数，从不对各代理的百分位数取平均，因此结果准确。`,
  },
  p50: {
    title: 'p50（中位数）',
    summary: '一半请求比它快，一半比它慢',
    body: `50% 的[[percentile|百分位数]]，接近大多数用户感受到的“平常”响应时间。

如果 p50 远低于[[mtt|平均值]]，说明少数非常慢的请求拉高了平均值。`,
  },
  p95: {
    title: 'p95',
    summary: '95% 的请求在此时间内完成',
    body: `95% 的[[percentile|百分位数]]。每 20 个请求中有 1 个比它更慢，因此反映了真实用户经常遇到的慢体验。

如果加大负载时 [[p50|p50]] 不变而 p95 上升，往往说明服务器某处（连接池、锁、线程）开始排队。`,
  },
  p99: {
    title: 'p99',
    summary: '99% 的请求在此时间内完成',
    body: `99% 的[[percentile|百分位数]]。反映每 100 个请求中出现 1 次的极慢请求，也称为尾部延迟。

一个页面调用多个 API 时，其中一个碰上 p99 的概率很高，所以用户感受到的次数比想象的多。常见原因有 GC 暂停、超时前的重试和冷缓存。`,
  },
  stddev: {
    title: '标准差',
    summary: '响应时间围绕平均值波动的程度',
    body: `表示数值偏离[[mtt|平均响应时间]]的程度。标准差大于平均值，说明响应时间非常不稳定。这时应相信[[percentile|百分位数]]而不是平均值。`,
  },
  'hdr-histogram': {
    title: 'HDR 直方图',
    summary: '用很少的内存精确收集响应时间的数据结构',
    body: `它不保存每个响应时间，而是统计落入许多极窄区间的次数。记录范围从 1 微秒到 1 小时，精度为 3 位有效数字。

多个[[agent|代理]]的直方图可以直接相加，因此合并后的[[percentile|百分位数]]依然准确。对百分位数取平均会得到错误的值，sgrinder 从不这样做。`,
  },
  'error-rate': {
    title: '错误率',
    summary: '失败请求占全部请求的比例',
    body: `失败的[[request|请求]] ÷ 全部请求。失败分为[[error-kinds|几种类型]]。

在负载测试中，错误率不再为 0 的那一刻很重要。如果混有错误，再高的 [[tps|TPS]] 也没有意义。请结合[[timeline|时间线]]和 [[vuser|vuser]] 数量，查看错误从何时开始。`,
  },
  'error-kinds': {
    title: '错误类型',
    summary: '按原因划分的失败：timeout、connect、http_4xx、http_5xx',
    body: `sgrinder 按原因分别统计失败。
• timeout：在[[timeout|请求超时]]内没有响应。服务器非常慢或卡住了
• connect：连接本身失败。服务器宕机、达到连接上限或被防火墙阻挡
• http_4xx：服务器认为请求有误（404、401、429 等）。多为脚本或测试数据的问题
• http_5xx：服务器内部错误（500、502、503）。承受不住负载时常见

[[script-error|脚本错误]]来自 Lua 脚本而不是服务器，因此单独统计。`,
  },
  'script-error': {
    title: '脚本错误',
    summary: '运行 Lua 脚本时发生的错误（拼写错误、nil 值等）',
    body: `[[script|脚本]]代码中的错误，与服务器的响应无关。例如使用了不存在的变量，或把空响应当作 [[json|JSON]] 读取。

出错时测试不会停止，只跳过该次[[iteration|迭代]]。首次出现的错误会立即显示在页面上。开始前先做一次[[validation|验证]]，就能发现大部分错误。`,
  },
  check: {
    title: 'check',
    summary: '在脚本中检查响应是否符合预期',
    body: `在脚本中写作 check(条件, "名称")，例如 check(res.status == 200, "下单成功")。

HTTP 200 的内容也可能是错的。check 有自己的通过率，因此能发现“响应很快但内容错误”的情况。失败的 check 与[[error-rate|错误率]]分开统计。`,
  },
  request: {
    title: '请求（即 nGrinder 的“测试”）',
    summary: '脚本发送的一次 HTTP 请求。统计按名称汇总',
    body: `脚本中 http.get、http.post 等的一次调用。用 name 选项命名后，会按名称统计 [[tps|TPS]]、[[mtt|响应时间]]和[[error-rate|错误]]。nGrinder 把它称为“测试”。

没有名称时使用“方法 + 路径”。如果路径中包含 ID，例如 /users/123，名称数量会无限增长，因此请务必设置 name。`,
  },
  iteration: {
    title: '迭代',
    summary: 'vuser 完整执行一次 run() 函数',
    body: `每个 [[vuser|vuser]] 会反复执行脚本的 run()，直到测试结束。执行一遍就是一次迭代，其中可以包含多个[[request|请求]]。

如果[[threshold|结束条件]]是迭代次数，每个 vuser 执行完相应次数后就结束。`,
  },
  vuser: {
    title: 'vuser（虚拟用户）',
    summary: '与其他用户同时运行脚本的一个模拟用户',
    body: `通过反复执行[[iteration|迭代]]来模拟一个真实用户。vuser 的数量就是“同时有多少人在使用”。

vuser 数与 TPS 不是一回事。vuser 在等待响应或处于[[think-time|思考时间]]时不会发送任何请求。两者的关系见[[littles-law|利特尔法则]]。

vuser 总数 = [[agent|代理]]数量 × 每个代理的 vuser。sgrinder 的 vuser 是异步任务，一个代理就能轻松运行数千个。它把 nGrinder 的进程 × 线程合并成了一个数字。`,
  },
  'littles-law': {
    title: '利特尔法则',
    summary: '并发用户数 = TPS ×（响应时间 + 思考时间）',
    body: `排队论中的基本公式。在负载测试中可以这样理解：

忙碌的 [[vuser|vuser]] ≈ [[tps|TPS]] ×（[[mtt|响应时间]] + [[think-time|思考时间]]）

例如 100 个 vuser、响应 0.1 秒、思考时间 0.9 秒，大约是 100 TPS。如果有 TPS 目标，可以反过来算出需要多少 vuser。

如果增加 vuser 后 TPS 不变，按公式响应时间必然变长了，也就是服务器已经[[saturation|饱和]]。`,
  },
  'think-time': {
    title: '思考时间',
    summary: '请求之间有意加入的停顿，即脚本中的 sleep()',
    body: `真实用户看完页面再点下一个按钮需要时间。在脚本中用 sleep(秒数) 加入。

没有思考时间时，vuser 会不停发送请求，所以很少的 [[vuser|vuser]] 也能产生很高的 [[tps|TPS]]。测量最大吞吐量时不要加，模拟“N 个真实用户”时要加。参见[[littles-law|利特尔法则]]。`,
  },
  saturation: {
    title: '饱和',
    summary: '服务器无法再处理更多请求、开始排队的临界点',
    body: `增加 [[vuser|vuser]] 后 [[tps|TPS]] 不再上升，只有[[mtt|响应时间]]和 [[p95]] 变长的临界点。服务器的真实极限就在附近。

此时查看[[monitoring|目标服务器监控]]有助于找到瓶颈。CPU 达到 100% 说明瓶颈在计算。如果 CPU 有富余却仍然很慢，原因往往是等待：数据库、锁或连接池。`,
  },
  'ramp-up': {
    title: '逐步加压',
    summary: '分步增加 vuser，而不是一次全部启动',
    body: `如果所有 [[vuser|vuser]] 同时到达，服务器的表现可能比实际更差，也难以判断问题从多大负载开始。逐步加压像台阶一样增加 vuser。

• 初始 vuser：从多少个开始（每个代理）
• 每步增加的 vuser：一级台阶的高度
• 步长间隔：一级台阶的长度
• 初始等待：启动第一批 vuser 前等待多久

观察每一步 [[tps|TPS]] 和 [[p95]] 的变化，就容易找到[[saturation|饱和]]点。

nGrinder 分别增加进程和线程。sgrinder 的 vuser 是轻量的异步任务，因此只增加 vuser 数量。`,
  },
  slo: {
    title: '目标 (SLO)',
    summary: '测试要通过必须满足的错误率、响应时间和吞吐量界限',
    body: `Service Level Objective：测试前设定的合格线，例如“错误率不超过 1%，[[p95]] 不超过 300 ms，平均 [[tps|TPS]] 不低于 1,000”。

报告顶部和实时页面会将目标与实际值比较，显示通过、警告或未达到。留空的项目不判定。没有目标的旧测试按错误率不超过 1% 判定。

只要有 [[check]] 失败，即使所有目标都达到，结果也是“警告”。`,
  },
  threshold: {
    title: '结束条件',
    summary: '测试按时间结束还是按迭代次数结束',
    body: `• 时间：到达设定的时长（如 10m 或 1h30m）后结束。通常选这个。
• 每个 vuser 的迭代次数：每个 [[vuser|vuser]] 完成相应次数的[[iteration|迭代]]后结束。适合工作量固定的情况，例如“创建 10,000 个订单”。

无论哪种方式，结束时处理中的请求只会在 [[graceful-stop|graceful stop]] 时间内等待。`,
  },
  agent: {
    title: '代理',
    summary: '产生负载（运行 vuser）的机器',
    body: `按照[[controller|控制器]]的指示启动 [[vuser|vuser]] 并发送请求的程序。一台不够时，可以把负载分散到多台。

如果代理自身过载（CPU 100%、网络占满），瓶颈就变成了代理而不是服务器，结果会出错。测试期间请务必查看[[monitoring|代理监控]]。

只使用管理员批准的代理。可以按[[region|区域]]分组。`,
  },
  controller: {
    title: '控制器',
    summary: '管理测试并向代理分配工作的服务器',
    body: `此网页背后的服务器。它保存[[script|脚本]]，测试开始时把脚本和设置发送给[[agent|代理]]，再把它们的统计汇总成[[timeline|实时图表]]和报告。`,
  },
  region: {
    title: '区域',
    summary: '按位置或网络划分的代理分组',
    body: `例如[[agent|代理]]分布在首尔和东京时，可以选择区域，单独测试“东京用户访问首尔服务器”的情况。留空则使用所有区域的代理。`,
  },
  'target-host': {
    title: '固定 IP 的主机',
    summary: '请求会发送到指定 IP 的域名',
    body: `发往该域名的请求会发送到填写的 IP，作用等同于 hosts 文件中的一行。Host 头和 TLS 证书校验仍使用域名。

可在不修改生产 DNS 的情况下，测试预发布服务器或负载均衡器后面的某一台服务器。`,
  },
  monitoring: {
    title: '监控',
    summary: '测试期间记录的代理的 CPU、内存和网络',
    body: `按[[sampling-interval|采样间隔]]记录[[agent|代理]]的资源使用情况。
• CPU：一直处于 100% 说明瓶颈在计算
• 内存：持续上升说明可能有泄漏
• 网络：收发的字节数。达到线路上限时，[[mttfb|MTTFB]] 仍然短，而 [[mtt|MTT]] 变长

目前还不能监控目标服务器。测试期间请用自己的监控工具查看它的 CPU、内存和网络。`,
  },
  bandwidth: {
    title: '响应字节',
    summary: '每秒接收的响应数据量',
    body: `按秒统计的响应正文总大小。接近网络上限时，即使服务器没有问题，[[mtt|响应时间]]也会变长。明显的特征是 [[mttfb|MTTFB]] 依然很短。`,
  },
  'sampling-interval': {
    title: '采样间隔',
    summary: '每隔几秒收集一次统计和监控数据',
    body: `默认 1 秒。图表上的一个点就是一个区间，[[tps|TPS]] 和[[percentile|百分位数]]按区间计算。

对于持续数小时的测试，设为 5 到 10 秒可以减少数据量，但短暂的尖峰可能会被抹平。`,
  },
  'ignore-samples': {
    title: '要忽略的样本',
    summary: '将最初几个区间排除在最终统计之外（预热）',
    body: `测试初期服务器比平时慢：缓存是空的，代码正在 JIT 编译，连接池正在创建。用此选项可以把这段时间排除在报告的平均值和[[percentile|百分位数]]之外。

例如[[sampling-interval|采样间隔]]为 1 秒时设为 10，就排除前 10 秒。图表上仍会显示。`,
  },
  'safe-distribution': {
    title: '逐个启动代理（安全分发）',
    summary: '依次启动代理，而不是同时启动',
    body: `如果多个[[agent|代理]]在同一瞬间打开连接，突然的涌入可能引发实际使用中不会出现的错误。开启后，代理会间隔几秒依次启动。与[[ramp-up|逐步加压]]配合使用，负载会上升得更平稳。`,
  },
  'too-many-errors': {
    title: '出现错误仍继续',
    summary: '即使错误率很高也不自动停止测试',
    body: `默认情况下，[[error-rate|错误率]]超过 50% 并持续 10 秒以上时测试会停止，避免继续冲击已经宕机的服务器。想有意重现故障或观察恢复过程时，请开启此选项。`,
  },
  'graceful-stop': {
    title: 'graceful stop',
    summary: '测试结束时等待处理中请求的时长',
    body: `时间到或点击停止后，不再启动新的[[iteration|迭代]]。已发送的请求会等待这么长时间，然后被中断。因此即使服务器没有响应或脚本陷入死循环，测试也一定会结束。

如果有迭代被中断，报告会注明。这意味着最后一个区间的数值可能略低。`,
  },
  timeout: {
    title: '请求超时',
    summary: '在此时间内没有响应就算失败',
    body: `等待一个请求的最长时间。超过后计为 [[error-kinds|timeout 错误]]。设为与真实客户端相同的超时，就能准确测出用户看到失败的频率。`,
  },
  param: {
    title: 'param',
    summary: '每次测试传给脚本的字符串',
    body: `用于在不修改[[script|脚本]]的情况下为每次测试改变某个值。脚本从全局变量 param 读取，例如目标环境的名称或商品 ID 范围。`,
  },
  insecure: {
    title: '跳过 TLS 验证',
    summary: '允许使用自签名证书的 HTTPS 服务器',
    body: `当测试服务器使用 HTTPS 但没有正式证书时开启。对生产服务器请保持关闭，否则可能漏掉证书问题。`,
  },
  script: {
    title: '脚本',
    summary: '描述 vuser 要做什么的 Lua 代码',
    body: `用 [[lua|Lua]] 5.4 编写。唯一必须有的是 run(vu) 函数。
• options：默认的 [[vuser|vuser]] 数、时长等
• init(vu)：每个 vuser 开始时执行一次（登录等）
• run(vu)：每次[[iteration|迭代]]要重复的内容

用 http.get/post 发送[[request|请求]]，用 [[check]] 检查响应，用 sleep 加入[[think-time|思考时间]]。每次保存都会生成一个[[revision|修订版本]]。`,
  },
  lua: {
    title: 'Lua',
    summary: 'sgrinder 脚本使用的小巧快速的脚本语言',
    body: `语法简单，容易上手。用 local 创建变量，用 end 结束代码块，用 .. 连接字符串。

sgrinder 为每个 [[vuser|vuser]] 提供独立的小型 Lua 运行环境，互不干扰。即使陷入死循环，也会在 [[graceful-stop|graceful stop]] 之后被强制停止。`,
  },
  json: {
    title: 'JSON',
    summary: 'API 之间交换数据的文本格式',
    body: `在脚本中，json.encode(表) 生成请求正文，json.decode(res.body) 把响应读成 Lua 表。如果响应不是 JSON，会出现[[script-error|脚本错误]]。`,
  },
  validation: {
    title: '脚本验证',
    summary: '用 1 个 vuser 试运行一次脚本',
    body: `在施加负载之前，用 1 个 [[vuser|vuser]] 各执行一次 init 和 run，并显示请求、响应状态、[[check]] 结果和 print 输出。可以尽早发现拼写错误、URL 错误等[[script-error|脚本错误]]。它会向目标服务器发送真实请求。`,
  },
  revision: {
    title: '修订版本',
    summary: '每次保存脚本时递增的版本号',
    body: `每次保存依次增加：r1、r2、r3 … 测试会记录启动时的修订版本，因此即使脚本后来有改动，也能准确知道运行的是哪份代码。还可以打开旧的修订版本并恢复。`,
  },
  resource: {
    title: '资源',
    summary: '与脚本一起使用的文件（如账号列表 CSV）',
    body: `上传到[[script|脚本]]所在文件夹的 CSV、JSON 或其他文件。例如把登录账号放在 users.csv 中，让每个 [[vuser|vuser]] 使用不同的账号。`,
  },
  schedule: {
    title: '预约运行',
    summary: '在设定的时间自动开始测试',
    body: `适合在清晨等无人值守或流量较低的时段运行。预约的测试显示在列表的“已预约”筛选中，开始前可以取消。如果开始时[[agent|代理]]不足，测试会标记为失败。`,
  },
  timeline: {
    title: '时间线图表',
    summary: '随时间变化的 TPS、响应时间、错误和 vuser',
    body: `横轴是测试开始后的时间，一个点是一个[[sampling-interval|采样区间]]。所有图表的光标同步移动，因此可以比较同一时刻的 [[tps|TPS]]、[[p95]]、错误和 [[vuser|vuser]]。

拖动可放大，双击可查看全部。“以表格查看”显示原始数值。`,
  },
  'env-var': {
    title: '环境变量 (env)',
    summary: '保存在脚本之外、以 env.BASE_URL 方式读取的值',
    body: `保存在设置页面而不是脚本中的值。脚本用 \`env.名称\` 读取。

把预发布和生产环境不同的值放在这里，例如目标服务器地址 (BASE_URL)。这样同一个[[script|脚本]]无需修改就能对另一台服务器运行。每个测试都可以用相同的名称覆盖它。

令牌和密码请标记为[[secret|机密]]。`,
  },
  secret: {
    title: '机密',
    summary: '需要隐藏的变量，如令牌或密码。加密保存，并在结果中遮盖',
    body: `不能出现在页面或结果中的[[env-var|环境变量]]。

它加密保存在控制器上，页面只显示最后两个字符。只在测试开始时发送给[[agent|代理]]。如果该值出现在[[error-sample|失败请求样本]]或[[script-error|脚本错误]]中，会替换为 ••••。Authorization 和 Cookie 等请求头始终会被遮盖。`,
  },
  'data-file': {
    title: '数据文件 (CSV)',
    summary: '为每个 vuser 提供不同值的文件，如账号列表',
    body: `用 \`data.csv("users.csv")\` 读取与脚本放在一起的 CSV 文件。第一行是列名。

- \`users:for_vu(vu)\`：每个 vuser 固定一行（vuser 1 用第 1 行）。适合登录账号等不能重复的数据
- \`users:next()\`：每次调用取下一行。在[[agent|代理]]之间分配，因此不会重复
- \`users:random()\`：任意一行

每个进程只读取一次文件，由所有 vuser 共享。保存测试时会固定到当时的[[revision|修订版本]]，之后修改文件不影响已结束的测试。`,
  },
  'load-model': {
    title: '负载模型',
    summary: '固定并发用户数，还是固定每秒请求数',
    body: `固定并发用户数（封闭模型）：N 个 [[vuser|vuser]] 在上一次[[iteration|迭代]]结束后立即开始下一次。服务器变慢时，发送量会自动减少。适合“1,000 人同时使用会怎样？”

固定每秒请求数（[[arrival-rate|到达率]]，开放模型）：无论服务器多慢，每秒都启动设定数量的迭代。适合“能承受每秒 500 个吗？”这类吞吐量目标，并能避免因服务器变慢反而使结果看起来更好的错觉（[[coordinated-omission|协调遗漏]]）。`,
  },
  'arrival-rate': {
    title: '到达率（每秒启动的迭代）',
    summary: '不管服务器快慢，每秒启动多少次场景',
    body: `在[[load-model|负载模型]]的“每秒请求数”中设置的值。脚本中的一次 run() 是一次迭代，如果 run() 中有 2 个请求，实际请求数就是两倍。

[[vuser|vuser]] 是执行这些迭代的（最大）工作单元数。可用[[littles-law|利特尔法则]]估算需要多少：每秒迭代数 × 每次迭代的秒数。每次 0.5 秒、每秒 200 次需要 100 个，留些余量约 150 个。

因所有工作单元都忙而无法启动的迭代，计为[[dropped-iterations|未能启动的迭代]]。`,
  },
  'dropped-iterations': {
    title: '未能启动的迭代',
    summary: '在到达率测试中，因没有空闲 vuser 而无法启动的迭代',
    body: `在[[arrival-rate|到达率]]测试中，预定时刻没有空闲 [[vuser|vuser]] 而无法启动的迭代数量。

它们会被丢弃，而不是排队后再发送，因为迟发请求的响应时间会掩盖实际等待的时间（[[coordinated-omission|协调遗漏]]）。

如果不为 0，说明没有发出全部目标负载。请增加 vuser 或[[agent|代理]]。如果是因为服务器变慢造成的，那本身就是一个结果。`,
  },
  'coordinated-omission': {
    title: '协调遗漏',
    summary: '服务器变慢时发送的请求也减少，导致慢的时间从统计中消失',
    body: `在固定 [[vuser|vuser]] 数的测试中，如果服务器卡住一秒，vuser 在这一秒内也无法发送新请求。“本应发送”的请求的等待时间没有计入统计，因此 [[p99]] 等尾部延迟看起来比实际更好。

如果想了解“每秒 N 个请求时”用户的体验，请使用[[arrival-rate|到达率]]模型。此时 sgrinder 不会让迟到的请求排队，而是计为[[dropped-iterations|未能启动的迭代]]。`,
  },
  'auto-stop': {
    title: '未达到目标时自动停止',
    summary: '错误率或 p95 持续未达到目标时停止测试',
    body: `当最近 N 秒的[[error-rate|错误率]]或 [[p95]] 未达到[[slo|目标]]时，控制器会停止测试。它根据整个窗口（至少 20 个请求）判断，避免一两个异常值就停止测试。

这是防止误将生产服务器压垮的安全网，也省去等待已经失败的测试。不使用平均 TPS 下限，因为在[[ramp-up|逐步加压]]期间它自然较低。`,
  },
  baseline: {
    title: '基准运行',
    summary: '同一脚本的其他运行与之比较的运行',
    body: `把调优或发布前的结果设为基准后，使用同一[[script|脚本]]的其他测试的报告会显示与它相比的变化。每个脚本可以设一个。

没有基准时，会与紧邻的上一次运行比较。要并排查看多个运行，请在测试列表中选择 2 到 4 个并点击“比较”。`,
  },
  'error-sample': {
    title: '失败请求样本',
    summary: '每种错误保留几个失败的请求及其响应正文',
    body: `“HTTP 500，3,000 次”并不能说明原因。sgrinder 按请求名称和错误类型，保留前 5 个请求和响应的头部与正文（最多 4 KB），总共最多 200 个。

如果把响应也传给 [[check]]（\`check(ok, "名称", res)\`），状态为 200 但内容错误的响应也会保留。

Authorization 和 Cookie 头以及[[secret|机密]]会被遮盖。使用“复制为 curl”可以在终端中再次发送相同的请求。`,
  },
  'agent-saturation': {
    title: '代理饱和',
    summary: '施压端的 CPU 达到上限，测量结果不可信',
    body: `当[[agent|代理]]的 CPU 超过 90% 时，它无法按时发送请求，记录响应也会延迟。即使不是服务器的问题，响应时间也会显得很长。

请增加代理或减少每个代理的 [[vuser|vuser]]。实时页面和报告会显示警告。`,
  },
  cidr: {
    title: '网段 (CIDR)',
    summary: '表示地址范围的写法。10.0.1.0/24 是 10.0.1.0 到 10.0.1.255 的 256 个地址',
    body: `用“起始地址/前缀长度”表示 IP 地址范围。斜杠后的数字越大，范围越小。/24 是 256 个地址，/22 是 1,024 个。

[[discovery|附近服务器扫描]]只覆盖不大于 /22 的私有网段（10.x、172.16–31.x、192.168.x）。AWS、GCP 和 NCP 的 VPC 子网通常也使用这些网段。`,
  },
  discovery: {
    title: '附近服务器扫描',
    summary: '代理在同一私有网络中查找 HTTP 服务器，并推荐测试目标和脚本',
    body: `[[agent|代理]]在自己的[[cidr|网段]]中以每秒约 50 次的速度缓慢探测 Web 端口（80、443、8080 等）和少数数据库端口，并读取有响应的服务器的首页、健康检查（/health 等）和 [[openapi|OpenAPI 文档]]。它不使用云厂商 API，因此在 AWS、GCP、NCP 或其他任何环境都一样工作。

安全工具可能把端口探测视为攻击，因此默认关闭；即使开启，每次扫描也会请您确认网段。即使扫描找到了服务器，也只能测试您有权进行负载测试的服务器。`,
  },
  'ip-address': {
    title: 'IP 地址',
    summary: '说明要与网络中哪台电脑通信的编号',
    body: `网络中的每台电脑都有一个地址，例如 192.168.0.23。可以把它看作一栋楼的地址：请求首先要找到正确的楼。

以 10、172.16–31 或 192.168 开头的是私有地址，只在您自己的网络内有效。127.0.0.1 始终表示“这台电脑自己”。`,
  },
  port: {
    title: '端口',
    summary: '电脑上带编号的门。每个服务器程序都在自己的门后等待',
    body: `一台电脑可以运行多个服务器。端口号（1 到 65535）说明请求是发给哪一个的。如果 [[ip-address|IP 地址]]是楼，端口就是门。

Web 服务器通常使用 80（HTTP）和 443（HTTPS），开发服务器常用 3000、5000 或 8080。有程序在等待时，端口就是“开放”的。外部不需要使用的门，最好用[[firewall|防火墙]]关上。`,
  },
  tls: {
    title: '加密 (TLS)',
    summary: '把对话封好，让途中的人无法读取。https 中的 s',
    body: `没有 TLS 时，请求就像明信片，途中的任何人都能看到内容，包括密码。使用 TLS 后，它就像封好的信。以 https:// 开头的地址都使用它。

每次建立新连接时，服务器都要为 TLS 多做一点工作，因此在负载测试中也能看出来。`,
  },
  firewall: {
    title: '防火墙',
    summary: '决定谁可以敲哪扇门的门卫',
    body: `根据地址和[[port|端口]]放行或阻止连接。您的电脑和路由器都有防火墙，在云上常称为安全组。

只开放别人需要的端口，例如 Web 服务器的 443。数据库和管理页面应只允许使用它们的服务器访问。`,
  },
  openapi: {
    title: 'OpenAPI (Swagger) 文档',
    summary: '列出服务器 API 及其输入格式的 JSON 文档',
    body: `由 Spring 的 springdoc (/v3/api-docs) 或 FastAPI (/openapi.json) 等框架自动生成的 API 文档。[[discovery|附近服务器扫描]]会从中挑选无需输入的 GET 端点来生成推荐脚本。`,
  },
}
