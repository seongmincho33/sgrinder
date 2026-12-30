# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | **简体中文** | [Español](README.es.md) | [Português](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**分布式 HTTP 负载测试工具：用您现有的硬件，得到可以信赖的数据。**

sgrinder 是一款用 Rust 编写的负载测试工具。您可以用 Lua 编写测试，通过命令行、终端界面（TUI）或可调度多个代理的 Web 界面运行，并实时查看结果。它的灵感来自 [nGrinder](https://github.com/naver/ngrinder)。

![Web 界面中的测试报告：全部目标达成，平均每秒 2,595 个请求，p95 为 74.2 ms](../images/report.png)

更喜欢待在终端里？`sgrinder tui` 不需要浏览器，因此通过 SSH 也能使用：

![终端界面中正在运行的测试：实时显示每秒请求数、响应时间、失败请求和虚拟用户数](../images/tui.png)

## 为什么选择 sgrinder

- **准确。** 在我们的测试中，sgrinder 报告的请求数和错误数与目标服务器自己的计数完全一致。即使 400 个虚拟用户不间断地发送请求，延迟与服务器自身计时的差距也只有约 0.3 ms。
- **轻量。** 在单个核心上全速运行 100 个虚拟用户，只占用 22 MB 内存。无需安装或调优 JVM。
- **测试一定会结束。** 无响应的服务器或陷入死循环的脚本都不会让测试一直挂着。代理与控制器断开连接后，会停止发送负载。
- **尽早失败，原因清楚。** 如果准备步骤一直失败，测试会立即停止。连接错误、超时、HTTP 错误和脚本错误分别统计。
- **百分位数真实可靠。** 代理发送完整的直方图，由控制器合并，因此 p95 和 p99 绝不是“平均值的平均值”。

## 与其他工具的比较

2026-12-26，我们在同一台 4 核机器上用 sgrinder 和 [Gatling](https://gatling.io) 运行了相同的场景。两款工具都为每个虚拟用户打开一个连接。

| | sgrinder | Gatling |
|---|---|---|
| 400 个用户时的 p99 延迟（服务器自身计时：100.01 ms） | **100.22 ms** | 101 ms |
| CPU 时间，2,000 个用户运行 60 秒 | **5.6 s** | 19.3 s |
| 内存，2,000 个用户 | **141 MB** | 244 MB |
| CPU 时间，10,000 个用户运行 60 秒 | **25 s** | 41 s |
| 内存，10,000 个用户 | 594 MB | **386 MB** |
| 单核每秒请求数（预热后） | 75,361 | 76,613 |

单核最大吞吐量不相上下，差距在测量误差之内。当用户像真人一样在请求之间停顿时，sgrinder 占用的 CPU 更少。10,000 个用户时，Gatling 占用的内存更少。

以上数据对应 sgrinder 提交 `2d35631`，使用 `scripts/build-pgo.sh` 构建，0.3.0 之后的 Linux 和 macOS 安装包也采用同样的方式。如果只用 `cargo build --release` 构建，最大吞吐量约低 10%。我们还用较早的版本与 k6、JMeter 和 Locust 做过比较。[基准测试详情与局限（英文）](../benchmarks.md)

## 快速开始

### 安装并启动

Linux 或 macOS：

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows（PowerShell）：

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

Web 界面会在 <http://localhost:7777> 打开，并已准备好一个代理。只有您自己的电脑可以访问。安装不需要管理员权限。如果提示找不到 `sgrinder`，请打开新的终端，或按照安装程序给出的提示操作。

第一次做负载测试？在首页点击**开始教程**，约 5 分钟带您完成第一次测试，无需 API 密钥。

### 使用其他电脑上的代理

如果一台电脑产生的负载不够，请用同样的方法在其他电脑上安装 sgrinder。这里填写第一台电脑的地址：

```bash
sgrinder start --listen 0.0.0.0:7777                 # 第一台电脑
sgrinder agent --controller http://192.168.0.10:7777 # 其他每台电脑
```

然后在**代理**页面批准每个新代理。[指南（英文）](../guide.md#agents-on-other-servers)介绍了如何用共享密钥免去批准。

控制器目前还没有登录功能。请只在可信的网络中开放 7777 端口。

### 命令行

按上面的方法安装，然后把以下内容保存为 `first.lua`：

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

在一个终端启动练习服务器，在另一个终端用 200 个虚拟用户测试一分钟：

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

想在终端里用界面操作？运行 `sgrinder tui`，可以选择脚本、实时查看数据并阅读报告。它自带练习测试，无需编写任何内容即可试用。

如需从源代码构建，请准备 [Rust 工具链](https://rustup.rs)和 C 编译器，然后运行 `cargo build --release`。

## 编写测试

`init` 对每个虚拟用户执行一次，`run` 会重复执行，直到测试结束。把响应传给 `check` 后，失败的响应会作为样本保留下来。

```lua
options = { vusers = 50, duration = "30s", ramp_up = "5s" }

local users = data.csv("users.csv")          -- columns: id,password

function init(vu)                            -- once per virtual user
  vu.user = users:for_vu(vu)
end

function run(vu)                             -- repeated until the test ends
  local res = http.post(env.BASE_URL .. "/login", json.encode(vu.user), {
    name = "login",
    headers = { ["content-type"] = "application/json" },
  })
  check(res.status == 200, "login ok", res)  -- failed responses are kept as samples
  sleep(1)
end
```

```bash
sgrinder run login.lua -e BASE_URL=https://staging.example.com
```

加上 `--rate 500` 后，无论服务器变得多慢，每秒都会启动 500 次迭代。详见[脚本参考（英文）](../guide.md#scripts-lua-54)。

## 主要功能

- **Web 界面：** 带版本记录的脚本编辑器、实时图表、报告、定时运行，以及多次运行结果的并排比较。
- **终端界面（TUI）：** 使用 `sgrinder tui` 设置测试、实时观察并阅读报告。测试在当前机器上运行，界面支持英语和韩语。[详细说明（英文）](../guide.md#terminal-ui)
- **通过或失败：** 为错误率和 p95 设定目标，超出目标时自动停止测试。
- **导入脚本：** 可以从 URL、`curl` 命令或 HAR 文件开始。
- **代理部署简单：** 代理只需主动连接控制器，因此无需开放端口，在 NAT 和防火墙后也能工作。
- **可选的 AI 功能：** 提供使用您自己的 Claude API 密钥的助手，以及面向 Claude Code、Cursor 等工具的 MCP 服务器。任何会发送流量的操作都必须经人工批准。

## 当前状态

sgrinder 还很年轻，请先在预发布环境中试用。以下功能尚未提供：

- HTTP/1.1 以外的协议（如 HTTP/2、gRPC 和 WebSocket）
- 用户账号和权限
- 目标服务器监控
- 导出到 Prometheus

## 了解更多

- [指南（英文）](../guide.md)：部署、设置、脚本参考、AI 与 MCP
- [基准测试（英文）](../benchmarks.md)：测试方法、完整结果，以及其他工具领先的项目

发现了错误、不准确的数据或不通顺的翻译？欢迎用任何语言[提交 issue](https://github.com/seongmincho33/sgrinder/issues)。

欢迎任何人参与开发，请参阅 [CONTRIBUTING.md](../../CONTRIBUTING.md)（英文）。安全问题请[私下报告](../../SECURITY.md)。

请只测试您自己拥有或已获得测试许可的系统。

## 许可证

[Apache License 2.0](../../LICENSE)
