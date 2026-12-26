//! Pass or fail for `sgrinder run`, so a CI job can stop on a bad result.

use anyhow::{bail, Result};
use serde::Serialize;
use sgrinder_engine::Report;

/// Exit code when a goal is missed (the same as k6 uses for thresholds). 1 stays for
/// tests that could not run.
pub const EXIT_GOAL_MISSED: i32 = 99;

/// Limits from the command line. The default error-rate limit is the web UI's.
#[derive(Debug, Clone)]
pub struct Goals {
    pub max_error_rate_pct: f64,
    pub max_p95_ms: Option<f64>,
    pub max_p99_ms: Option<f64>,
    pub min_rps: Option<f64>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct GoalResult {
    pub name: &'static str,
    pub actual: f64,
    pub limit: f64,
    pub ok: bool,
}

impl Goals {
    pub fn validate(&self) -> Result<()> {
        if !(0.0..=100.0).contains(&self.max_error_rate_pct) {
            bail!("--max-error-rate must be between 0 and 100 (percent)");
        }
        if self.min_rps.is_some_and(|v| !v.is_finite() || v <= 0.0) {
            bail!("--min-rps must be a positive number");
        }
        Ok(())
    }

    /// One result per goal. A test without a single request always fails: it says
    /// nothing about the server, so it must not look like a pass.
    /// Script errors are held to the error-rate goal, because the scenario did not run
    /// as written.
    pub fn judge(&self, r: &Report) -> Vec<GoalResult> {
        let t = &r.total;
        if t.count == 0 {
            return vec![GoalResult {
                name: "requests",
                actual: 0.0,
                limit: 1.0,
                ok: false,
            }];
        }
        let at_most = |name, actual, limit| GoalResult {
            name,
            actual,
            limit,
            ok: actual <= limit,
        };
        let mut out = vec![at_most(
            "error_rate_pct",
            t.errors as f64 * 100.0 / t.count as f64,
            self.max_error_rate_pct,
        )];
        let broken: u64 = r.script_errors.values().sum();
        if broken > 0 {
            let share = broken as f64 * 100.0 / r.iterations.max(1) as f64;
            out.push(at_most(
                "script_error_pct",
                share.min(100.0),
                self.max_error_rate_pct,
            ));
        }
        out.extend(self.max_p95_ms.map(|l| at_most("p95_ms", t.p95_ms, l)));
        out.extend(self.max_p99_ms.map(|l| at_most("p99_ms", t.p99_ms, l)));
        out.extend(self.min_rps.map(|l| GoalResult {
            name: "rps",
            actual: r.rps,
            limit: l,
            ok: r.rps >= l,
        }));
        out
    }
}

impl GoalResult {
    pub fn line(&self) -> String {
        let mark = if self.ok { "✓" } else { "✗" };
        let (a, l) = (self.actual, self.limit);
        match self.name {
            "requests" => format!("{mark} no request was sent"),
            "error_rate_pct" => format!("{mark} error rate {a:.2}% (goal: at most {l}%)"),
            "script_error_pct" => {
                format!("{mark} iterations with a script error {a:.2}% (goal: at most {l}%)")
            }
            "rps" => format!("{mark} rps {a:.1} (goal: at least {l})"),
            n => format!(
                "{mark} {} {a:.2}ms (goal: at most {l}ms)",
                n.trim_end_matches("_ms")
            ),
        }
    }
}
