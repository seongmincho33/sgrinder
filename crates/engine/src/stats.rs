//! Latency and error statistics.
//!
//! Samples are recorded into a fixed number of mutex-protected shards (a vuser always
//! writes to the same shard), and a collector drains every shard once per second.
//! Percentiles come from merged HDR histograms, never from averaged percentiles, so
//! totals stay exact no matter how many vusers or agents feed them.

use crate::phases::{self, Breakdown, PhaseReport, Split};
use hdrhistogram::Histogram;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// Highest latency we track, in microseconds (1 hour). Larger values are clamped.
const MAX_LATENCY_US: u64 = 3_600_000_000;
/// Cap on distinct request names, so dynamic URLs cannot exhaust memory.
pub const MAX_NAMES: usize = 500;
pub const OTHER_NAME: &str = "(other)";
/// Failed-request samples kept per (request name, error) pair, and in total per test.
pub const SAMPLES_PER_KIND: usize = 5;
pub const MAX_SAMPLES: usize = 200;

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
    /// Sum of the times to first byte, over the `ttfb_count` requests that got a response.
    pub ttfb_us: u64,
    pub ttfb_count: u64,
    pub statuses: BTreeMap<u16, u64>,
    pub error_kinds: BTreeMap<String, u64>,
    /// Where the time went, as far as `hist` does not say it. See [`Metric::phases`].
    pub breakdown: Option<Box<Breakdown>>,
}

impl Default for Metric {
    fn default() -> Self {
        Self {
            hist: new_hist(),
            count: 0,
            errors: 0,
            bytes: 0,
            ttfb_us: 0,
            ttfb_count: 0,
            statuses: BTreeMap::new(),
            error_kinds: BTreeMap::new(),
            breakdown: None,
        }
    }
}

impl Metric {
    /// Where the time went; `None` if it is not known for any request.
    pub fn phases(&self) -> Option<PhaseReport> {
        phases::report(&self.hist, self.breakdown.as_deref())
    }

    /// Mean time to first byte in milliseconds (0 if no response arrived).
    pub fn ttfb_ms(&self) -> f64 {
        self.ttfb_us as f64 / 1000.0 / self.ttfb_count.max(1) as f64
    }

    pub fn merge(&mut self, o: &Metric) {
        self.merge_outcomes(o);
        if let Some(b) = &o.breakdown {
            self.breakdown.get_or_insert_default().merge(b);
        }
    }

    /// Merges everything except the breakdown.
    fn merge_outcomes(&mut self, o: &Metric) {
        // Bounds are identical, so add() cannot fail.
        let _ = self.hist.add(&o.hist);
        self.count += o.count;
        self.errors += o.errors;
        self.bytes += o.bytes;
        self.ttfb_us += o.ttfb_us;
        self.ttfb_count += o.ttfb_count;
        for (k, v) in &o.statuses {
            *self.statuses.entry(*k).or_default() += v;
        }
        for (k, v) in &o.error_kinds {
            *self.error_kinds.entry(k.clone()).or_default() += v;
        }
    }
}

/// One failed request (or failed `check`) kept with its request and response, so a
/// report can show *why* it failed instead of only how often. Sensitive headers and
/// secret values are masked before the sample leaves the engine; bodies are truncated.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ErrorSample {
    pub at_unix_ms: u64,
    pub vu: u64,
    pub name: String,
    pub method: String,
    pub url: String,
    /// 0 when no response arrived.
    pub status: u16,
    /// Short category, the same key as in `error_kinds` ("HTTP 500", "timeout", "check: ...").
    pub error: String,
    /// Longer description for transport errors.
    pub detail: String,
    pub duration_ms: f64,
    pub request_headers: Vec<(String, String)>,
    /// First [`BODY_LIMIT`] bytes, lossily decoded as UTF-8.
    pub request_body: String,
    /// Full size, so the UI can say the body was cut.
    pub request_bytes: u64,
    pub response_headers: Vec<(String, String)>,
    pub response_body: String,
    pub response_bytes: u64,
}

/// Bytes of each body kept in an [`ErrorSample`].
pub const BODY_LIMIT: usize = 4096;

impl ErrorSample {
    fn kind_key(&self) -> (&str, &str) {
        (&self.name, &self.error)
    }
}

/// Appends samples while respecting [`SAMPLES_PER_KIND`] and [`MAX_SAMPLES`].
pub fn push_samples(into: &mut Vec<ErrorSample>, new: &[ErrorSample]) {
    for s in new {
        if into.len() >= MAX_SAMPLES {
            return;
        }
        let same = into.iter().filter(|x| x.kind_key() == s.kind_key()).count();
        if same < SAMPLES_PER_KIND {
            into.push(s.clone());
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
    /// Iterations an arrival-rate test should have started but could not, because every
    /// vuser in the pool was busy. Not hidden by waiting: that would understate latency.
    pub dropped_iterations: u64,
    /// Requests cut off at the end of the test that had not waited long enough to be
    /// called failed. See [`Recorder::unfinished`].
    pub unfinished_requests: u64,
    pub error_samples: Vec<ErrorSample>,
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
        self.dropped_iterations += o.dropped_iterations;
        self.unfinished_requests += o.unfinished_requests;
        push_samples(&mut self.error_samples, &o.error_samples);
    }

    /// All requests together, without the breakdown, so not for [`Metric::phases`]. Runs
    /// every second.
    pub fn total(&self) -> Metric {
        let mut t = Metric::default();
        for m in self.requests.values() {
            t.merge_outcomes(m);
        }
        t
    }

    /// Like [`Interval::total`], with the breakdown. For the final report.
    pub fn full_total(&self) -> Metric {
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
    /// Time until the response headers arrived; `None` if none did.
    pub ttfb_us: Option<u64>,
    pub split: Split,
    pub status: u16,
    pub bytes: u64,
    /// `None` on success, otherwise a short error category.
    pub error: Option<&'a str>,
}

/// Sharded recorder shared by all vusers in one process.
pub struct Recorder {
    shards: Vec<Mutex<Interval>>,
    dropped: AtomicU64,
    /// Samples not yet drained, plus how many were ever taken per kind (so a test keeps
    /// at most a few samples per error instead of the first 200 of one noisy error).
    samples: Mutex<SampleBook>,
}

#[derive(Default)]
struct SampleBook {
    pending: Vec<ErrorSample>,
    taken: HashMap<(String, String), usize>,
    total: usize,
}

impl Recorder {
    pub fn new(shards: usize) -> Self {
        Self {
            shards: (0..shards.max(1))
                .map(|_| Mutex::new(Interval::default()))
                .collect(),
            dropped: AtomicU64::new(0),
            samples: Mutex::new(SampleBook::default()),
        }
    }

    pub fn dropped_iteration(&self) {
        self.dropped.fetch_add(1, Ordering::Relaxed);
    }

    /// Keeps a failed-request sample if there is room for its kind. `build` runs only
    /// when the sample is kept, so the copying cost is paid a few times per error kind.
    pub fn error_sample(&self, name: &str, error: &str, build: impl FnOnce() -> ErrorSample) {
        let mut b = self.samples.lock().unwrap_or_else(|p| p.into_inner());
        if b.total >= MAX_SAMPLES {
            return;
        }
        let key = (name.to_string(), error.to_string());
        let n = b.taken.entry(key).or_default();
        if *n >= SAMPLES_PER_KIND {
            return;
        }
        *n += 1;
        b.total += 1;
        b.pending.push(build());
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
        if let Some(t) = s.ttfb_us {
            m.ttfb_us += t;
            m.ttfb_count += 1;
        }
        let known = match &s.split {
            Split::Plain => {
                if s.ttfb_us.is_none() {
                    m.breakdown.get_or_insert_default().unanswered += 1;
                }
                None
            }
            Split::Known(times) => Some(Some(times)),
            Split::Unknown => Some(None),
        };
        if let Some(times) = known {
            let us = s.latency_us.clamp(1, MAX_LATENCY_US);
            let b = m.breakdown.get_or_insert_default();
            b.record(us, times, s.ttfb_us.is_some());
        }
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

    /// Counts a request that was cut off at the end of the test without being called
    /// failed (it had not even waited for the graceful-stop time). Reported so that no
    /// request disappears silently.
    pub fn unfinished(&self, vu: u64) {
        self.shard(vu).unfinished_requests += 1;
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
        out.dropped_iterations = self.dropped.swap(0, Ordering::Relaxed);
        out.error_samples = std::mem::take(
            &mut self
                .samples
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .pending,
        );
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
    /// Mean time to first byte.
    pub mttfb_ms: f64,
    pub min_ms: f64,
    pub p50_ms: f64,
    pub p90_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
    pub statuses: BTreeMap<u16, u64>,
    pub error_kinds: BTreeMap<String, u64>,
    /// Where the time went; `None` if it is not known for any request.
    pub phases: Option<PhaseReport>,
}

impl LatencySummary {
    pub fn with_phases(m: &Metric) -> Self {
        Self {
            phases: m.phases(),
            ..Self::from(m)
        }
    }
}

/// Without the phases, which take longer to compute.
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
            mttfb_ms: m.ttfb_ms(),
            min_ms: if empty { 0.0 } else { ms(h.min()) },
            p50_ms: ms(h.value_at_quantile(0.50)),
            p90_ms: ms(h.value_at_quantile(0.90)),
            p95_ms: ms(h.value_at_quantile(0.95)),
            p99_ms: ms(h.value_at_quantile(0.99)),
            max_ms: ms(h.max()),
            statuses: m.statuses.clone(),
            error_kinds: m.error_kinds.clone(),
            phases: None,
        }
    }
}

/// Wire form of an [`Interval`], sent from agents to the controller. Histograms travel
/// in the compact HDR V2 + deflate encoding (base64), so the controller can merge them
/// exactly instead of averaging percentiles.
pub mod wire {
    use super::{new_hist, ErrorSample, Interval, Metric};
    use crate::phases::{Breakdown, Cell, PhaseStat, PHASES};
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
        #[serde(default)]
        pub ttfb_us: u64,
        #[serde(default)]
        pub ttfb_count: u64,
        /// (status, count) pairs. A list, not a map: integer map keys do not survive
        /// JSON inside internally tagged enums.
        pub statuses: Vec<(u16, u64)>,
        pub error_kinds: BTreeMap<String, u64>,
        /// Missing from agents of 0.2.0 and older.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub breakdown: Option<WireBreakdown>,
    }

    #[derive(Serialize, Deserialize, Clone, Debug, Default)]
    pub struct WireBreakdown {
        pub connects: u64,
        pub unanswered: u64,
        /// Histogram or "".
        pub other: String,
        /// (histogram or "", count, sum in microseconds) by phase.
        pub phases: Vec<(String, u64, u64)>,
        /// (index, count, sums in microseconds by phase) of the cells in use.
        pub cells: Vec<(usize, u64, [u64; PHASES])>,
    }

    #[derive(Serialize, Deserialize, Clone, Debug, Default)]
    pub struct WireInterval {
        pub requests: BTreeMap<String, WireMetric>,
        pub checks: BTreeMap<String, (u64, u64)>,
        pub iterations: u64,
        pub script_errors: BTreeMap<String, u64>,
        #[serde(default)]
        pub dropped_iterations: u64,
        #[serde(default)]
        pub unfinished_requests: u64,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        pub error_samples: Vec<ErrorSample>,
    }

    fn pack(ser: &mut V2DeflateSerializer, h: &hdrhistogram::Histogram<u64>) -> String {
        let mut buf = Vec::new();
        // Writing to a Vec cannot fail for a valid histogram.
        let _ = ser.serialize(h, &mut buf);
        base64::engine::general_purpose::STANDARD.encode(&buf)
    }

    fn unpack(de: &mut Deserializer, s: &str) -> Result<hdrhistogram::Histogram<u64>> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(s)
            .context("bad histogram encoding")?;
        de.deserialize(&mut bytes.as_slice())
            .map_err(|e| anyhow::anyhow!("bad histogram: {e:?}"))
    }

    fn pack_breakdown(ser: &mut V2DeflateSerializer, b: &Breakdown) -> WireBreakdown {
        let other = b.other.as_ref().map(|h| pack(ser, h));
        let phases = b.phases.iter().map(|p| {
            let h = p.hist.as_ref().map(|h| pack(ser, h)).unwrap_or_default();
            (h, p.count, p.sum_us)
        });
        WireBreakdown {
            connects: b.connects,
            unanswered: b.unanswered,
            other: other.unwrap_or_default(),
            phases: phases.collect(),
            cells: (b.cells.iter().enumerate())
                .filter(|(_, c)| c.count > 0)
                .map(|(i, c)| (i, c.count, c.us))
                .collect(),
        }
    }

    fn unpack_breakdown(de: &mut Deserializer, w: &WireBreakdown) -> Result<Breakdown> {
        let mut b = Breakdown {
            connects: w.connects,
            unanswered: w.unanswered,
            other: match w.other.as_str() {
                "" => None,
                h => Some(unpack(de, h)?),
            },
            ..Default::default()
        };
        for (stat, (h, count, sum_us)) in b.phases.iter_mut().zip(&w.phases) {
            *stat = PhaseStat {
                hist: match h.as_str() {
                    "" => None,
                    h => Some(unpack(de, h)?),
                },
                count: *count,
                sum_us: *sum_us,
            };
        }
        for (i, count, us) in &w.cells {
            *b.cell(*i) = Cell {
                count: *count,
                us: *us,
            };
        }
        Ok(b)
    }

    pub fn encode(iv: &Interval) -> WireInterval {
        let mut ser = V2DeflateSerializer::new();
        let requests = iv
            .requests
            .iter()
            .map(|(k, m)| {
                (
                    k.clone(),
                    WireMetric {
                        hist: pack(&mut ser, &m.hist),
                        count: m.count,
                        errors: m.errors,
                        bytes: m.bytes,
                        ttfb_us: m.ttfb_us,
                        ttfb_count: m.ttfb_count,
                        statuses: m.statuses.iter().map(|(k, v)| (*k, *v)).collect(),
                        error_kinds: m.error_kinds.clone(),
                        breakdown: Some(pack_breakdown(
                            &mut ser,
                            m.breakdown.as_deref().unwrap_or(&Breakdown::default()),
                        )),
                    },
                )
            })
            .collect();
        WireInterval {
            requests,
            checks: iv.checks.clone(),
            iterations: iv.iterations,
            script_errors: iv.script_errors.clone(),
            dropped_iterations: iv.dropped_iterations,
            unfinished_requests: iv.unfinished_requests,
            error_samples: iv.error_samples.clone(),
        }
    }

    pub fn decode(w: &WireInterval) -> Result<Interval> {
        let mut de = Deserializer::new();
        let mut requests = HashMap::new();
        for (k, m) in &w.requests {
            let h = unpack(&mut de, &m.hist)?;
            let breakdown = match &m.breakdown {
                Some(b) => unpack_breakdown(&mut de, b)?,
                None => Breakdown::unknown(&h),
            };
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
                    ttfb_us: m.ttfb_us,
                    ttfb_count: m.ttfb_count,
                    statuses: m.statuses.iter().copied().collect(),
                    error_kinds: m.error_kinds.clone(),
                    breakdown: Some(Box::new(breakdown)),
                },
            );
        }
        Ok(Interval {
            requests,
            checks: w.checks.clone(),
            iterations: w.iterations,
            script_errors: w.script_errors.clone(),
            dropped_iterations: w.dropped_iterations,
            unfinished_requests: w.unfinished_requests,
            error_samples: w.error_samples.clone(),
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::phases::Split;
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
                        ttfb_us: Some(i * 50),
                        split: Split::Plain,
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
