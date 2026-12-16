//! Latency and error statistics.
//!
//! Samples are recorded into a fixed number of mutex-protected shards (a vuser always
//! writes to the same shard), and a collector drains every shard once per second.
//! Percentiles come from merged HDR histograms, never from averaged percentiles, so
//! totals stay exact no matter how many vusers or agents feed them.

use hdrhistogram::Histogram;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

/// Highest latency we track, in microseconds (1 hour). Larger values are clamped.
const MAX_LATENCY_US: u64 = 3_600_000_000;
/// Cap on distinct request names, so dynamic URLs cannot exhaust memory.
pub const MAX_NAMES: usize = 500;
pub const OTHER_NAME: &str = "(other)";

fn new_hist() -> Histogram<u64> {
    Histogram::new_with_bounds(1, MAX_LATENCY_US, 3).expect("valid histogram bounds")
}

/// Statistics for one request name.
#[derive(Clone)]
pub struct Metric {
    pub hist: Histogram<u64>,
    pub count: u64,
    pub errors: u64,
    pub bytes: u64,
    pub statuses: BTreeMap<u16, u64>,
    pub error_kinds: BTreeMap<String, u64>,
}

impl Default for Metric {
    fn default() -> Self {
        Self {
            hist: new_hist(),
            count: 0,
            errors: 0,
            bytes: 0,
            statuses: BTreeMap::new(),
            error_kinds: BTreeMap::new(),
        }
    }
}

impl Metric {
    pub fn merge(&mut self, o: &Metric) {
        // Bounds are identical, so add() cannot fail.
        let _ = self.hist.add(&o.hist);
        self.count += o.count;
        self.errors += o.errors;
        self.bytes += o.bytes;
        for (k, v) in &o.statuses {
            *self.statuses.entry(*k).or_default() += v;
        }
        for (k, v) in &o.error_kinds {
            *self.error_kinds.entry(k.clone()).or_default() += v;
        }
    }
}

/// Everything recorded during one interval (or the whole run).
#[derive(Default, Clone)]
pub struct Interval {
    pub requests: HashMap<String, Metric>,
    pub checks: BTreeMap<String, (u64, u64)>,
    pub iterations: u64,
    pub script_errors: BTreeMap<String, u64>,
}

impl Interval {
    pub fn merge(&mut self, o: &Interval) {
        for (name, m) in &o.requests {
            let name = if self.requests.contains_key(name) || self.requests.len() < MAX_NAMES {
                name.as_str()
            } else {
                OTHER_NAME
            };
            self.requests.entry(name.to_string()).or_default().merge(m);
        }
        for (k, (p, f)) in &o.checks {
            let e = self.checks.entry(k.clone()).or_default();
            e.0 += p;
            e.1 += f;
        }
        self.iterations += o.iterations;
        for (k, v) in &o.script_errors {
            *self.script_errors.entry(k.clone()).or_default() += v;
        }
    }

    pub fn total(&self) -> Metric {
        let mut t = Metric::default();
        for m in self.requests.values() {
            t.merge(m);
        }
        t
    }
}

/// One request outcome.
pub struct Sample<'a> {
    pub name: &'a str,
    pub latency_us: u64,
    pub status: u16,
    pub bytes: u64,
    /// `None` on success, otherwise a short error category.
    pub error: Option<&'a str>,
}

/// Sharded recorder shared by all vusers in one process.
pub struct Recorder {
    shards: Vec<Mutex<Interval>>,
}

impl Recorder {
    pub fn new(shards: usize) -> Self {
        Self {
            shards: (0..shards.max(1))
                .map(|_| Mutex::new(Interval::default()))
                .collect(),
        }
    }

    fn shard(&self, vu: u64) -> std::sync::MutexGuard<'_, Interval> {
        let m = &self.shards[(vu as usize) % self.shards.len()];
        // A panic while holding the lock must not take the whole test down.
        m.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn request(&self, vu: u64, s: Sample<'_>) {
        let mut sh = self.shard(vu);
        let name = if sh.requests.contains_key(s.name) || sh.requests.len() < MAX_NAMES {
            s.name
        } else {
            OTHER_NAME
        };
        let m = match sh.requests.get_mut(name) {
            Some(m) => m,
            None => sh.requests.entry(name.to_string()).or_default(),
        };
        m.hist
            .saturating_record(s.latency_us.clamp(1, MAX_LATENCY_US));
        m.count += 1;
        m.bytes += s.bytes;
        if s.status != 0 {
            *m.statuses.entry(s.status).or_default() += 1;
        }
        if let Some(e) = s.error {
            m.errors += 1;
            *m.error_kinds.entry(e.to_string()).or_default() += 1;
        }
    }

    pub fn check(&self, vu: u64, name: &str, pass: bool) {
        let mut sh = self.shard(vu);
        let e = match sh.checks.get_mut(name) {
            Some(e) => e,
            None => sh.checks.entry(name.to_string()).or_default(),
        };
        if pass {
            e.0 += 1
        } else {
            e.1 += 1
        }
    }

    pub fn iteration(&self, vu: u64) {
        self.shard(vu).iterations += 1;
    }

    pub fn script_error(&self, vu: u64, msg: &str) {
        let mut sh = self.shard(vu);
        let msg: String = msg.chars().take(300).collect();
        *sh.script_errors.entry(msg).or_default() += 1;
    }

    /// Takes everything recorded since the previous drain.
    pub fn drain(&self) -> Interval {
        let mut out = Interval::default();
        for s in &self.shards {
            let taken = std::mem::take(&mut *s.lock().unwrap_or_else(|p| p.into_inner()));
            out.merge(&taken);
        }
        out
    }
}

/// Serializable latency summary, in milliseconds.
#[derive(Serialize, Clone, Debug)]
pub struct LatencySummary {
    pub count: u64,
    pub errors: u64,
    pub bytes: u64,
    pub mean_ms: f64,
    pub min_ms: f64,
    pub p50_ms: f64,
    pub p90_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
    pub statuses: BTreeMap<u16, u64>,
    pub error_kinds: BTreeMap<String, u64>,
}

impl From<&Metric> for LatencySummary {
    fn from(m: &Metric) -> Self {
        let h = &m.hist;
        let ms = |us: u64| us as f64 / 1000.0;
        let empty = h.is_empty();
        Self {
            count: m.count,
            errors: m.errors,
            bytes: m.bytes,
            mean_ms: if empty { 0.0 } else { h.mean() / 1000.0 },
            min_ms: if empty { 0.0 } else { ms(h.min()) },
            p50_ms: ms(h.value_at_quantile(0.50)),
            p90_ms: ms(h.value_at_quantile(0.90)),
            p95_ms: ms(h.value_at_quantile(0.95)),
            p99_ms: ms(h.value_at_quantile(0.99)),
            max_ms: ms(h.max()),
            statuses: m.statuses.clone(),
            error_kinds: m.error_kinds.clone(),
        }
    }
}

/// Wire form of an [`Interval`], sent from agents to the controller. Histograms travel
/// in the compact HDR V2 + deflate encoding (base64), so the controller can merge them
/// exactly instead of averaging percentiles.
pub mod wire {
    use super::{new_hist, Interval, Metric};
    use anyhow::{Context, Result};
    use base64::Engine as _;
    use hdrhistogram::serialization::{Deserializer, Serializer, V2DeflateSerializer};
    use serde::{Deserialize, Serialize};
    use std::collections::{BTreeMap, HashMap};

    #[derive(Serialize, Deserialize, Clone, Debug, Default)]
    pub struct WireMetric {
        pub hist: String,
        pub count: u64,
        pub errors: u64,
        pub bytes: u64,
        /// (status, count) pairs. A list, not a map: integer map keys do not survive
        /// JSON inside internally tagged enums.
        pub statuses: Vec<(u16, u64)>,
        pub error_kinds: BTreeMap<String, u64>,
    }

    #[derive(Serialize, Deserialize, Clone, Debug, Default)]
    pub struct WireInterval {
        pub requests: BTreeMap<String, WireMetric>,
        pub checks: BTreeMap<String, (u64, u64)>,
        pub iterations: u64,
        pub script_errors: BTreeMap<String, u64>,
    }

    pub fn encode(iv: &Interval) -> WireInterval {
        let mut ser = V2DeflateSerializer::new();
        let requests = iv
            .requests
            .iter()
            .map(|(k, m)| {
                let mut buf = Vec::new();
                // Writing to a Vec cannot fail for a valid histogram.
                let _ = ser.serialize(&m.hist, &mut buf);
                (
                    k.clone(),
                    WireMetric {
                        hist: base64::engine::general_purpose::STANDARD.encode(&buf),
                        count: m.count,
                        errors: m.errors,
                        bytes: m.bytes,
                        statuses: m.statuses.iter().map(|(k, v)| (*k, *v)).collect(),
                        error_kinds: m.error_kinds.clone(),
                    },
                )
            })
            .collect();
        WireInterval {
            requests,
            checks: iv.checks.clone(),
            iterations: iv.iterations,
            script_errors: iv.script_errors.clone(),
        }
    }

    pub fn decode(w: &WireInterval) -> Result<Interval> {
        let mut de = Deserializer::new();
        let mut requests = HashMap::new();
        for (k, m) in &w.requests {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(&m.hist)
                .context("bad histogram encoding")?;
            let h: hdrhistogram::Histogram<u64> = de
                .deserialize(&mut bytes.as_slice())
                .map_err(|e| anyhow::anyhow!("bad histogram: {e:?}"))?;
            // Re-home into a histogram with our standard bounds so merges never fail.
            let mut hist = new_hist();
            let _ = hist.add(&h);
            requests.insert(
                k.clone(),
                Metric {
                    hist,
                    count: m.count,
                    errors: m.errors,
                    bytes: m.bytes,
                    statuses: m.statuses.iter().copied().collect(),
                    error_kinds: m.error_kinds.clone(),
                },
            );
        }
        Ok(Interval {
            requests,
            checks: w.checks.clone(),
            iterations: w.iterations,
            script_errors: w.script_errors.clone(),
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::stats::{Recorder, Sample};

        #[test]
        fn roundtrip_keeps_percentiles() {
            let r = Recorder::new(2);
            for i in 1..=1000u64 {
                r.request(
                    i,
                    Sample {
                        name: "a",
                        latency_us: i * 100,
                        status: 200,
                        bytes: 10,
                        error: None,
                    },
                );
            }
            let iv = r.drain();
            let back = decode(&encode(&iv)).unwrap();
            let (a, b) = (&iv.requests["a"], &back.requests["a"]);
            assert_eq!(a.count, b.count);
            assert_eq!(
                a.hist.value_at_quantile(0.99),
                b.hist.value_at_quantile(0.99)
            );
        }
    }
}
