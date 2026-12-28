//! Controller and agent for distributed sgrinder tests (M1 skeleton).
//!
//! - The **controller** (`sgrinder serve`) serves the web UI and the control API,
//!   stores scripts and test results, and merges statistics from agents.
//! - An **agent** (`sgrinder agent`) opens one outbound WebSocket to the controller,
//!   reports its resource usage, and runs the engine when the controller asks it to.
//!   Agents need no inbound port, so they can sit behind NAT or a firewall next to
//!   the system under test.
//!
//! Agents send the raw HDR histograms of every one-second interval, and the controller
//! merges them, so percentiles across agents are exact.

pub mod agent;
pub mod agent_key;
pub mod api;
pub mod assistant;
pub mod connection;
pub mod discovery;
pub mod envvars;
mod guard;
pub mod mcp;
pub mod practice;
pub mod protocol;
pub mod scripts;
pub mod security;
pub mod server;
mod sysmon;

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Resolves on Ctrl-C or SIGTERM (what service managers send).
pub async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut term = match signal(SignalKind::terminate()) {
            Ok(s) => s,
            Err(_) => {
                let _ = tokio::signal::ctrl_c().await;
                return;
            }
        };
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
