//! Test options. Values come from the script's `options` table and can be overridden
//! from the command line.

use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::time::Duration;

#[derive(Clone, Debug, Serialize)]
pub struct Options {
    /// Number of virtual users.
    pub vusers: u64,
    /// How long the main phase lasts (after ramp-up starts). Ignored if `iterations` ends first.
    #[serde(with = "humantime_serde_compat")]
    pub duration: Duration,
    /// Vusers are started evenly over this period.
    #[serde(with = "humantime_serde_compat")]
    pub ramp_up: Duration,
    /// Optional per-vuser iteration limit.
    pub iterations: Option<u64>,
    /// How long in-flight iterations may keep running after the test ends before they are cut off.
    #[serde(with = "humantime_serde_compat")]
    pub graceful_stop: Duration,
    /// Default per-request timeout.
    #[serde(with = "humantime_serde_compat")]
    pub timeout: Duration,
    /// Skip TLS certificate verification (self-signed test servers).
    pub insecure: bool,
    /// Arrival-rate model: start this many iterations per second, whatever the server's
    /// speed. `vusers` is then the size of the vuser pool that runs them. During
    /// `ramp_up` the rate grows linearly from zero. `None` = closed model (each vuser
    /// loops as fast as the script lets it).
    pub rate: Option<f64>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            vusers: 1,
            duration: Duration::from_secs(10),
            ramp_up: Duration::ZERO,
            iterations: None,
            graceful_stop: Duration::from_secs(5),
            timeout: Duration::from_secs(30),
            insecure: false,
            rate: None,
        }
    }
}

impl Options {
    pub fn validate(&self) -> Result<()> {
        if self.vusers == 0 {
            bail!("vusers must be at least 1");
        }
        if self.duration.is_zero() && self.iterations.is_none() {
            bail!("set a duration or an iteration count, otherwise the test would never end");
        }
        if self.ramp_up > self.duration && self.iterations.is_none() {
            bail!(
                "ramp_up ({}) is longer than duration ({}); some vusers would never start",
                humantime::format_duration(self.ramp_up),
                humantime::format_duration(self.duration)
            );
        }
        if let Some(r) = self.rate {
            if !(r.is_finite() && r > 0.0) {
                bail!("rate must be a positive number of iterations per second");
            }
            if self.duration.is_zero() {
                bail!("an arrival-rate test (rate) needs a duration");
            }
            if self.iterations.is_some() {
                bail!("rate and iterations cannot be used together; use duration");
            }
        }
        if self.timeout.is_zero() {
            bail!("timeout must be greater than zero");
        }
        Ok(())
    }
}

/// Parses "30s", "2m", "1h30m", or a plain number of seconds.
pub fn parse_duration(s: &str) -> Result<Duration> {
    let s = s.trim();
    if let Ok(secs) = s.parse::<f64>() {
        if secs < 0.0 || !secs.is_finite() {
            bail!("duration must be a non-negative number: {s}");
        }
        return Ok(Duration::from_secs_f64(secs));
    }
    humantime::parse_duration(s)
        .with_context(|| format!("invalid duration '{s}' (examples: 30s, 2m, 1h30m)"))
}

mod humantime_serde_compat {
    use serde::Serializer;
    use std::time::Duration;
    pub fn serialize<S: Serializer>(d: &Duration, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&humantime::format_duration(*d).to_string())
    }
}
