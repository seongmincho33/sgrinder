//! Messages between agents and the controller (JSON text frames over one WebSocket).

use serde::{Deserialize, Serialize};
use sgrinder_engine::options::StepRamp;
use sgrinder_engine::stats::wire::WireInterval;
use sgrinder_engine::Options;
use std::collections::BTreeMap;
use std::net::IpAddr;
use std::time::Duration;

/// 2: host pinning. An agent that ignored it would send load to the wrong server, so
/// older agents are refused instead of being trusted to skip unknown fields.
pub const PROTOCOL_VERSION: u32 = 2;

/// Engine options in a form that survives JSON (durations in seconds).
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WireOptions {
    pub vusers: u64,
    pub duration_secs: f64,
    pub ramp_up_secs: f64,
    pub iterations: Option<u64>,
    pub graceful_stop_secs: f64,
    pub timeout_secs: f64,
    pub insecure: bool,
    #[serde(default)]
    pub rate: Option<f64>,
    #[serde(default)]
    pub steps: Option<StepRamp>,
}

impl From<&Options> for WireOptions {
    fn from(o: &Options) -> Self {
        Self {
            vusers: o.vusers,
            duration_secs: o.duration.as_secs_f64(),
            ramp_up_secs: o.ramp_up.as_secs_f64(),
            iterations: o.iterations,
            graceful_stop_secs: o.graceful_stop.as_secs_f64(),
            timeout_secs: o.timeout.as_secs_f64(),
            insecure: o.insecure,
            rate: o.rate,
            steps: o.steps,
        }
    }
}

impl From<&WireOptions> for Options {
    fn from(o: &WireOptions) -> Self {
        let d = |s: f64| Duration::from_secs_f64(s.max(0.0));
        Self {
            vusers: o.vusers,
            duration: d(o.duration_secs),
            ramp_up: d(o.ramp_up_secs),
            iterations: o.iterations,
            graceful_stop: d(o.graceful_stop_secs),
            timeout: d(o.timeout_secs),
            insecure: o.insecure,
            rate: o.rate,
            steps: o.steps,
        }
    }
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ToController {
    Hello {
        protocol: u32,
        name: String,
        region: String,
        version: String,
        /// Proves that the agent belongs to this controller (see `agent_key`).
        #[serde(default)]
        key: Option<String>,
        /// Random id of this agent process, the same on every reconnect.
        #[serde(default)]
        instance: String,
    },
    Status {
        cpu_pct: f64,
        mem_used_bytes: u64,
        mem_total_bytes: u64,
        rx_bps: f64,
        tx_bps: f64,
    },
    Tick {
        test_id: String,
        active_vusers: u64,
        interval: WireInterval,
    },
    Done {
        test_id: String,
        end_reason: String,
        hard_stopped: bool,
        error: Option<String>,
        /// How long the engine ran.
        #[serde(default)]
        duration_secs: Option<f64>,
    },
    /// Nearby-server discovery (networks after connecting, scan progress and results).
    Discovery { event: crate::discovery::AgentEvent },
    /// Answers `ToAgent::CheckSecurity`: what was seen, or why nothing was looked at.
    Security {
        check_id: String,
        result: Result<Box<crate::security::SiteFacts>, String>,
    },
    /// Answers `ToAgent::CheckConnection`, step by step.
    Connection {
        check_id: String,
        event: crate::connection::Event,
    },
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ToAgent {
    Welcome {
        id: String,
        /// False: no work until someone approves this agent in the web UI.
        #[serde(default = "yes")]
        approved: bool,
    },
    Start {
        test_id: String,
        script: String,
        options: Box<WireOptions>,
        /// `env.NAME` values (secrets included) and data files by script name.
        #[serde(default)]
        env: BTreeMap<String, String>,
        #[serde(default)]
        files: BTreeMap<String, String>,
        /// Values to mask in samples and errors.
        #[serde(default)]
        secrets: Vec<String>,
        #[serde(default)]
        vu_id_offset: u64,
        /// (this agent's index, agents in the test)
        #[serde(default)]
        partition: (u64, u64),
        /// The script's global `param`.
        #[serde(default)]
        param: String,
        /// Host names pinned to an address.
        #[serde(default)]
        hosts: Vec<(String, IpAddr)>,
    },
    Stop {
        test_id: String,
    },
    /// Ask the agent process to exit (a supervisor such as Docker restarts it).
    Shutdown,
    /// Look for HTTP services on a private range near the agent.
    Discover {
        request: crate::discovery::ScanRequest,
    },
    CancelDiscover {
        scan_id: String,
    },
    /// Look at the security settings of a server. Never during a load test.
    CheckSecurity {
        request: crate::security::CheckRequest,
    },
    CancelSecurity {
        check_id: String,
    },
    /// Check the way to one server. Never during a load test.
    CheckConnection {
        request: crate::connection::CheckRequest,
    },
    CancelConnection {
        check_id: String,
    },
    /// Count the devices this computer already knows. Nothing is sent to the network.
    CountNeighbors {
        request_id: String,
    },
    /// Ask an outside service which address this computer's network shows to the internet.
    /// Only sent when a person pressed the button for it.
    PublicAddress {
        request_id: String,
    },
}

fn yes() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use sgrinder_engine::stats::{wire, Recorder, Sample};

    #[test]
    fn tick_message_roundtrips_through_json() {
        let r = Recorder::new(1);
        r.request(
            1,
            Sample {
                name: "home",
                latency_us: 1500,
                ttfb_us: Some(900),
                split: sgrinder_engine::phases::Split::Plain,
                status: 200,
                bytes: 5,
                error: None,
            },
        );
        let msg = ToController::Tick {
            test_id: "t".into(),
            active_vusers: 1,
            interval: wire::encode(&r.drain()),
        };
        let text = serde_json::to_string(&msg).unwrap();
        let ToController::Tick { interval, .. } = serde_json::from_str(&text).unwrap() else {
            panic!("wrong variant")
        };
        let iv = wire::decode(&interval).unwrap();
        assert_eq!(iv.requests["home"].count, 1);
        assert_eq!(iv.requests["home"].statuses[&200], 1);
    }
}
