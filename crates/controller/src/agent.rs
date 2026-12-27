//! `sgrinder agent`: connects to a controller and runs tests on its behalf.
//!
//! The agent only makes an outbound connection, reconnects with backoff when the
//! controller goes away, and cancels a running test if it loses the controller, so a
//! load test can never keep running unsupervised.

use crate::discovery::AgentEvent;
use crate::protocol::{ToAgent, ToController, PROTOCOL_VERSION};
use crate::sysmon::SysMon;
use anyhow::{Context, Result};
use futures_util::{SinkExt, StreamExt};
use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::script::ScriptEnv;
use sgrinder_engine::stats::wire;
use sgrinder_engine::{run_with_intervals, Options, RunConfig};
use std::path::PathBuf;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

pub struct AgentConfig {
    /// Controller base URL, e.g. `http://controller:7777`.
    pub controller: String,
    pub name: String,
    pub region: String,
    /// Accept nearby-server discovery requests (`--no-discovery` turns this off).
    pub allow_discovery: bool,
    /// The controller's agent key: with it, no one has to approve this agent.
    pub key: Option<String>,
    /// File with the key, read on every connect because the controller may create it later.
    pub key_file: Option<PathBuf>,
}

/// A controller that pings and then stays silent for this long is gone.
const CONTROLLER_TIMEOUT: Duration = Duration::from_secs(30);

/// Name of an agent that was not given one: the host name.
pub fn default_name() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .or_else(|| sysinfo::System::host_name().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "agent".into())
}

/// Runs forever, reconnecting as needed. Returns only on a shutdown request.
pub async fn run_agent(cfg: AgentConfig) -> Result<()> {
    let url = ws_url(&cfg.controller)?;
    let instance = crate::agent_key::random();
    let mut backoff = 1u64;
    loop {
        match session(&url, &cfg, &instance).await {
            Ok(true) => {
                eprintln!("controller asked this agent to shut down");
                return Ok(());
            }
            Ok(false) => {
                eprintln!("disconnected from controller");
                backoff = 1;
            }
            Err(e) => eprintln!("cannot reach controller at {url}: {e:#}"),
        }
        eprintln!("reconnecting in {backoff}s");
        tokio::time::sleep(Duration::from_secs(backoff)).await;
        backoff = (backoff * 2).min(10);
    }
}

fn ws_url(base: &str) -> Result<String> {
    let base = base.trim_end_matches('/');
    let rest = if let Some(r) = base.strip_prefix("http://") {
        format!("ws://{r}")
    } else if let Some(r) = base.strip_prefix("https://") {
        format!("wss://{r}")
    } else if base.starts_with("ws://") || base.starts_with("wss://") {
        base.to_string()
    } else {
        format!("ws://{base}")
    };
    Ok(format!("{rest}/api/agents/connect"))
}

struct Running {
    test_id: String,
    cancel: CancelToken,
}

/// One connection. Returns Ok(true) if the controller asked us to exit.
async fn session(url: &str, cfg: &AgentConfig, instance: &str) -> Result<bool> {
    let (ws, _) = tokio_tungstenite::connect_async(url)
        .await
        .context("connect failed")?;
    let (mut sink, mut stream) = ws.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<ToController>();

    out_tx.send(ToController::Hello {
        protocol: PROTOCOL_VERSION,
        name: cfg.name.clone(),
        region: cfg.region.clone(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        key: cfg
            .key
            .as_deref()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .or_else(|| cfg.key_file.as_deref().and_then(crate::agent_key::read)),
        instance: instance.to_string(),
    })?;

    // What discovery would scan from here (sent even when discovery is refused, so the
    // UI can say why).
    let vantage = crate::discovery::net::Vantage::detect().await;
    out_tx.send(ToController::Discovery {
        event: AgentEvent::Networks {
            networks: vantage.networks.clone(),
            allowed: cfg.allow_discovery,
            computer: Some(vantage.computer.iter().map(|a| a.to_string()).collect()),
            can_check: cfg.allow_discovery,
            can_connect: true,
        },
    })?;

    // Writer task.
    let writer = tokio::spawn(async move {
        while let Some(m) = out_rx.recv().await {
            let Ok(text) = serde_json::to_string(&m) else {
                continue;
            };
            if sink.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });

    // Resource reporter.
    let status_tx = out_tx.clone();
    let reporter = tokio::spawn(async move {
        let mut mon = SysMon::new();
        let mut t = tokio::time::interval(Duration::from_secs(1));
        loop {
            t.tick().await;
            let s = mon.sample();
            if status_tx
                .send(ToController::Status {
                    cpu_pct: s.cpu_pct,
                    mem_used_bytes: s.mem_used,
                    mem_total_bytes: s.mem_total,
                    rx_bps: s.rx_bps,
                    tx_bps: s.tx_bps,
                })
                .is_err()
            {
                break;
            }
        }
    });

    let mut running: Option<Running> = None;
    let mut scanning: Option<(String, CancelToken)> = None;
    let mut checking: Option<(String, CancelToken)> = None;
    let mut connecting: Option<(String, CancelToken)> = None;
    let mut shutdown = false;
    let mut pinged = false;
    loop {
        // Only a controller that sends pings can be judged by its silence.
        let limit = if pinged {
            CONTROLLER_TIMEOUT
        } else {
            Duration::from_secs(u64::MAX / 4)
        };
        let msg = match tokio::time::timeout(limit, stream.next()).await {
            Ok(Some(msg)) => msg,
            Ok(None) => break,
            Err(_) => {
                eprintln!("the controller stopped responding");
                break;
            }
        };
        let text = match msg {
            Ok(Message::Text(t)) => t,
            Ok(Message::Ping(_)) => {
                pinged = true;
                continue;
            }
            Ok(Message::Close(_)) | Err(_) => break,
            Ok(_) => continue,
        };
        let Ok(cmd) = serde_json::from_str::<ToAgent>(&text) else {
            eprintln!("ignoring unknown message from controller");
            continue;
        };
        match cmd {
            ToAgent::Welcome { id, approved } => {
                eprintln!("connected to {url} as {id}");
                if !approved {
                    eprintln!(
                        "waiting for approval: approve this agent on the Agents page of the web UI, \
                         or start it with the controller's key (--key)"
                    );
                }
            }
            ToAgent::Start {
                test_id,
                script,
                options,
                mut env,
                files,
                secrets,
                vu_id_offset,
                partition,
                param,
                hosts,
            } => {
                if let Some(r) = &running {
                    if !r.cancel.is_cancelled() {
                        let _ = out_tx.send(ToController::Done {
                            test_id,
                            end_reason: "rejected".into(),
                            hard_stopped: false,
                            error: Some(format!("agent is busy with test {}", r.test_id)),
                            duration_secs: None,
                        });
                        continue;
                    }
                }
                // A check would add its own requests to the measurement.
                for (_, c) in checking.take().into_iter().chain(connecting.take()) {
                    c.cancel();
                }
                let cancel = CancelToken::new();
                running = Some(Running {
                    test_id: test_id.clone(),
                    cancel: cancel.clone(),
                });
                crate::practice::add_env(&mut env, &cfg.controller);
                eprintln!("starting test {test_id} with {} vusers", options.vusers);
                let opts: Options = options.as_ref().into();
                let tx = out_tx.clone();
                tokio::spawn(async move {
                    let tick_tx = tx.clone();
                    let tid = test_id.clone();
                    let res = run_with_intervals(
                        RunConfig {
                            source: script,
                            chunk_name: format!("@{test_id}"),
                            options: opts,
                            script_env: ScriptEnv {
                                env,
                                files: files.into_iter().map(|(k, v)| (k, v.into())).collect(),
                                base_dir: None,
                                secrets,
                                partition,
                                param,
                                hosts,
                            },
                            vu_id_offset,
                        },
                        cancel.clone(),
                        move |t, iv| {
                            let _ = tick_tx.send(ToController::Tick {
                                test_id: tid.clone(),
                                active_vusers: t.active_vusers,
                                interval: wire::encode(iv),
                            });
                        },
                    )
                    .await;
                    let done = match res {
                        Ok(r) => ToController::Done {
                            test_id: test_id.clone(),
                            end_reason: r.end_reason,
                            hard_stopped: r.hard_stopped,
                            error: None,
                            duration_secs: Some(r.duration_secs),
                        },
                        Err(e) => ToController::Done {
                            test_id: test_id.clone(),
                            end_reason: "error".into(),
                            hard_stopped: false,
                            error: Some(format!("{e:#}")),
                            duration_secs: None,
                        },
                    };
                    eprintln!("test {test_id} done");
                    // Mark finished so a new Start is accepted.
                    cancel.cancel();
                    let _ = tx.send(done);
                });
            }
            ToAgent::Stop { test_id } => {
                if let Some(r) = &running {
                    if r.test_id == test_id {
                        eprintln!("stopping test {test_id}");
                        r.cancel.cancel();
                    }
                }
            }
            ToAgent::Discover { request } => {
                let refuse = if !cfg.allow_discovery {
                    Some("This agent was started with --no-discovery and refuses scans")
                } else if running.as_ref().is_some_and(|r| !r.cancel.is_cancelled()) {
                    Some("Scans don't run during a load test")
                } else if scanning.as_ref().is_some_and(|(_, c)| !c.is_cancelled()) {
                    Some("A scan is already running")
                } else {
                    None
                };
                if let Some(why) = refuse {
                    let _ = out_tx.send(ToController::Discovery {
                        event: AgentEvent::Done {
                            scan_id: request.scan_id,
                            error: Some(why.into()),
                            cancelled: false,
                        },
                    });
                    continue;
                }
                eprintln!("scanning for nearby servers {}", request.cidr);
                let cancel = CancelToken::new();
                scanning = Some((request.scan_id.clone(), cancel.clone()));
                let tx = out_tx.clone();
                let send = std::sync::Arc::new(move |event| {
                    let _ = tx.send(ToController::Discovery { event });
                });
                let from = vantage.clone();
                tokio::spawn(async move {
                    crate::discovery::scan::run(request, from, cancel.clone(), send).await;
                    cancel.cancel();
                });
            }
            ToAgent::CountNeighbors { request_id } => {
                if !cfg.allow_discovery {
                    continue;
                }
                let (tx, from) = (out_tx.clone(), vantage.clone());
                tokio::spawn(async move {
                    let known = crate::discovery::presence::count_known(&from).await;
                    let _ = tx.send(ToController::Discovery {
                        event: AgentEvent::Neighbors { request_id, known },
                    });
                });
            }
            ToAgent::PublicAddress { request_id } => {
                if !cfg.allow_discovery {
                    continue;
                }
                let tx = out_tx.clone();
                tokio::spawn(async move {
                    let address = crate::discovery::net::public_address().await;
                    let _ = tx.send(ToController::Discovery {
                        event: AgentEvent::PublicAddress {
                            request_id,
                            address,
                        },
                    });
                });
            }
            ToAgent::CancelDiscover { scan_id } => {
                if let Some((id, c)) = &scanning {
                    if *id == scan_id {
                        c.cancel();
                    }
                }
            }
            ToAgent::CheckSecurity { request } => {
                let check_id = request.check_id.clone();
                let refuse = if !cfg.allow_discovery {
                    Some("This agent was started with --no-discovery and refuses scans")
                } else if running.as_ref().is_some_and(|r| !r.cancel.is_cancelled()) {
                    Some("A security check doesn't run during a load test")
                } else {
                    None
                };
                if let Some(why) = refuse {
                    let _ = out_tx.send(ToController::Security {
                        check_id,
                        result: Err(why.into()),
                    });
                    continue;
                }
                let cancel = CancelToken::new();
                if let Some((_, old)) = checking.replace((check_id.clone(), cancel.clone())) {
                    old.cancel();
                }
                let (tx, from) = (out_tx.clone(), vantage.clone());
                tokio::spawn(async move {
                    tokio::select! {
                        // Dropping the check ends its connections at once.
                        _ = cancel.cancelled() => {}
                        result = crate::security::look::run(request, from) => {
                            let result = result.map(Box::new);
                            let _ = tx.send(ToController::Security { check_id, result });
                        }
                    }
                });
            }
            ToAgent::CancelSecurity { check_id } => {
                if let Some((id, c)) = &checking {
                    if *id == check_id {
                        c.cancel();
                    }
                }
            }
            ToAgent::CheckConnection { request } => {
                use crate::connection::{look, Event};
                let check_id = request.check_id.clone();
                let tx = out_tx.clone();
                let send = move |event| {
                    let check_id = check_id.clone();
                    let _ = tx.send(ToController::Connection { check_id, event });
                };
                if running.as_ref().is_some_and(|r| !r.cancel.is_cancelled()) {
                    let error = "A connection check doesn't run during a load test";
                    send(Event::Done {
                        error: Some(error.into()),
                    });
                    continue;
                }
                let cancel = CancelToken::new();
                if let Some((_, old)) =
                    connecting.replace((request.check_id.clone(), cancel.clone()))
                {
                    old.cancel();
                }
                let from = vantage.clone();
                tokio::spawn(async move {
                    tokio::select! {
                        // Dropping the check ends its connections at once.
                        _ = cancel.cancelled() => {}
                        _ = look::run(request, from, send) => {}
                    }
                });
            }
            ToAgent::CancelConnection { check_id } => {
                if let Some((id, c)) = &connecting {
                    if *id == check_id {
                        c.cancel();
                    }
                }
            }
            ToAgent::Shutdown => {
                shutdown = true;
                break;
            }
        }
    }
    // Never keep generating load without a controller watching.
    if let Some(r) = running {
        r.cancel.cancel();
    }
    for (_, c) in scanning.into_iter().chain(checking).chain(connecting) {
        c.cancel();
    }
    reporter.abort();
    drop(out_tx);
    let _ = tokio::time::timeout(Duration::from_secs(2), writer).await;
    Ok(shutdown)
}
