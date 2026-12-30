# sgrinder

[English](../../README.md) | [한국어](README.ko.md) | **日本語** | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Português](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md)

[![CI](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml/badge.svg)](https://github.com/seongmincho33/sgrinder/actions/workflows/ci.yml)

**手元のマシンで、信頼できる数値を得るための分散 HTTP 負荷テストツールです。**

sgrinder は Rust で書かれた負荷テストツールです。テストは Lua で記述し、コマンドライン、ターミナル UI (TUI)、または複数のエージェントを使う Web UI から実行して、結果をリアルタイムで確認できます。[nGrinder](https://github.com/naver/ngrinder) に着想を得ています。

![Web UI のテストレポート: すべての目標を達成、平均 2,595 リクエスト/秒、p95 は 74.2 ms](../images/report.png)

ターミナルで完結させたい場合は `sgrinder tui` を使います。ブラウザーが不要なので、SSH 接続先でも動きます。

![ターミナル UI で実行中のテスト: 毎秒リクエスト数、応答時間、失敗したリクエスト、仮想ユーザー数をリアルタイムで表示](../images/tui.png)

## sgrinder を選ぶ理由

- **正確です。** 私たちのテストでは、sgrinder が報告したリクエスト数とエラー数は、対象サーバー自身のカウントとすべて一致しました。400 人の仮想ユーザーが休みなく送信しているときも、レイテンシとサーバー側の計測値との差は約 0.3 ms でした。
- **軽量です。** 1 コアで仮想ユーザー 100 人を全速で動かしたときのメモリ使用量は 22 MB でした。JVM のインストールやチューニングは不要です。
- **テストは必ず終わります。** 応答しないサーバーや無限ループに陥ったスクリプトがあっても、テストは終了します。コントローラーとの接続を失ったエージェントは負荷の送信を止めます。
- **失敗は早く、はっきり伝えます。** 準備処理が失敗し続けるテストはすぐに停止します。接続エラー、タイムアウト、HTTP エラー、スクリプトエラーは別々に集計します。
- **パーセンタイルは本物です。** エージェントがヒストグラム全体を送り、コントローラーが統合します。p95 や p99 が「平均の平均」になることはありません。

## 他のツールとの比較

2026-12-26 に、同じ 4 コアのマシン上で sgrinder と [Gatling](https://gatling.io) に同じシナリオを実行させました。どちらも仮想ユーザーごとに接続を 1 つ開いています。

| | sgrinder | Gatling |
|---|---|---|
| 400 ユーザー時の p99 レイテンシ (サーバー側の計測値: 100.01 ms) | **100.22 ms** | 101 ms |
| CPU 時間、2,000 ユーザーで 60 秒 | **5.6 s** | 19.3 s |
| メモリ、2,000 ユーザー | **141 MB** | 244 MB |
| CPU 時間、10,000 ユーザーで 60 秒 | **25 s** | 41 s |
| メモリ、10,000 ユーザー | 594 MB | **386 MB** |
| 1 コアでの 1 秒あたりリクエスト数 (ウォームアップ後) | 75,361 | 76,613 |

コアあたりの最大スループットは互角で、差は測定誤差の範囲内です。実際の利用者のようにリクエストの合間に待ち時間があるテストでは、sgrinder のほうが CPU を使いません。10,000 ユーザー時のメモリは Gatling のほうが少なく済みます。

この数値は、`scripts/build-pgo.sh` でビルドした sgrinder のコミット `2d35631` のものです。0.3.0 より後の Linux 版と macOS 版のダウンロードも同じ方法でビルドしています。`cargo build --release` だけでビルドすると、最大スループットは約 10% 低くなります。以前のバージョンを k6、JMeter、Locust と比較した結果もあります。[ベンチマークの詳細と限界 (英語)](../benchmarks.md)

## クイックスタート

### インストールして始める

Linux または macOS:

```bash
curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
sgrinder start
```

Windows (PowerShell):

```powershell
irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
sgrinder start
```

<http://localhost:7777> で Web UI が開き、エージェント 1 つがすぐ使える状態になります。アクセスできるのは自分のコンピューターだけです。インストールに管理者権限は不要です。`sgrinder` が見つからない場合は、新しいターミナルを開くか、インストーラーが表示した案内に従ってください。

負荷テストが初めてなら、ホーム画面の**チュートリアルを始める**を押してください。約5分で最初のテストまで案内します。APIキーは不要です。

### ほかのコンピューターのエージェントを使う

1 台では負荷が足りない場合は、ほかのコンピューターにも同じ方法で sgrinder をインストールしてください。アドレスには 1 台目のコンピューターのものを指定します。

```bash
sgrinder start --listen 0.0.0.0:7777                 # 1 台目のコンピューター
sgrinder agent --controller http://192.168.0.10:7777 # ほかの各コンピューター
```

その後、**エージェント**画面で新しいエージェントを承認してください。共有キーを使って承認を省く方法は[ガイド (英語)](../guide.md#agents-on-other-servers)にあります。

コントローラーにはまだログイン機能がありません。ポート 7777 は信頼できるネットワーク内だけで公開してください。

### コマンドライン

上の手順でインストールし、次の内容を `first.lua` として保存します。

```lua
function run()
  http.get("http://127.0.0.1:8080/")
end
```

1 つ目のターミナルで練習用サーバーを起動し、2 つ目のターミナルから仮想ユーザー 200 人で 1 分間テストします。

```bash
sgrinder target                                  # terminal 1
sgrinder run first.lua -u 200 -d 1m --ramp-up 10s # terminal 2
```

ターミナルの画面で操作したい場合は `sgrinder tui` を使います。スクリプトの選択、リアルタイムの数値、レポートの確認までできます。練習用のテストが付いているので、何も書かずに試せます。

ソースからビルドする場合は、[Rust ツールチェーン](https://rustup.rs)と C コンパイラーを用意して `cargo build --release` を実行してください。

## テストを書く

`init` は仮想ユーザーごとに 1 回、`run` はテストが終わるまで繰り返し実行されます。`check` にレスポンスを渡すと、失敗したレスポンスがサンプルとして残ります。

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

`--rate 500` を付けると、サーバーがどれだけ遅くなっても毎秒 500 回の反復を開始します。詳しくは[スクリプトリファレンス (英語)](../guide.md#scripts-lua-54)をご覧ください。

## 主な機能

- **Web UI:** リビジョン管理付きのスクリプトエディター、リアルタイムのグラフ、レポート、予約実行、実行結果の並列比較。
- **ターミナル UI (TUI):** `sgrinder tui` でテストの設定、リアルタイムの確認、レポートの閲覧ができます。テストは操作中のマシンで実行され、画面は英語と韓国語に対応しています。[詳細 (英語)](../guide.md#terminal-ui)
- **合否判定:** エラー率と p95 の目標を設定し、超えたらテストを自動で停止できます。
- **スクリプトの取り込み:** URL、`curl` コマンド、HAR ファイルから始められます。
- **手軽なエージェント:** エージェントはコントローラーへの外向き接続しか使わないため、ポートを開けなくても NAT やファイアウォールの内側で動きます。
- **必要なら AI も:** 自分の Claude API キーで使うアシスタントと、Claude Code や Cursor などのツール向けの MCP サーバーがあります。トラフィックを送る操作には、必ず人の承認が必要です。

## 現在の状況

sgrinder はまだ若いプロジェクトです。まずはステージング環境でお試しください。次の機能はまだありません。

- HTTP/1.1 以外のプロトコル (HTTP/2、gRPC、WebSocket など)
- ユーザーアカウントと権限
- 対象サーバーの監視
- Prometheus へのエクスポート

## 詳しく知る

- [ガイド (英語)](../guide.md): デプロイ、設定、スクリプトリファレンス、AI と MCP
- [ベンチマーク (英語)](../benchmarks.md): 測定方法、全結果、他のツールが優れている点

バグ、数値の誤り、不自然な翻訳を見つけたら、どの言語でもかまいませんので [issue を作成](https://github.com/seongmincho33/sgrinder/issues)してください。

開発への参加はどなたでも歓迎します。[CONTRIBUTING.md](../../CONTRIBUTING.md)（英語）をご覧ください。セキュリティの問題は[非公開で報告](../../SECURITY.md)してください。

自分が所有しているシステム、またはテストの許可を得たシステムにだけ使用してください。

## ライセンス

[Apache License 2.0](../../LICENSE)
