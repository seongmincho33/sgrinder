//! Where the time of a request went: looking up the name, connecting, the TLS handshake,
//! waiting for the server, and receiving the body.
//!
//! Three rules keep the numbers honest:
//! - The phases of a request add up to its latency exactly. A request that failed counts
//!   its time in the phase it was stuck in, so timeouts do not vanish.
//! - A phase that did not happen is not a zero. Most requests reuse a connection and
//!   have no DNS, TCP or TLS phase; the statistics of those phases leave them out.
//! - Percentiles of phases cannot be added up, so they do not say what made the slowest
//!   requests slow. [`Cell`]s keep the phases summed by latency, which does.

use hdrhistogram::Histogram;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const PHASES: usize = 5;
/// Names in reports, in the order of [`Phase`].
pub const PHASE_NAMES: [&str; PHASES] = ["dns", "tcp", "tls", "wait", "receive"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Dns,
    Tcp,
    Tls,
    /// From sending the request until the response headers arrived.
    Wait,
    /// The rest of the body, if it did not arrive together with the headers.
    Receive,
}

/// When one request entered its phases.
///
/// Kept with the connections of a vuser and written only when something other than a
/// plain exchange happens: a new connection, a redirect, another client. Following every
/// request through its phases cost 2 to 4% of the throughput.
#[derive(Default)]
pub struct Marks {
    any: AtomicBool,
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    marks: Vec<Mark>,
    /// Another client sent the request, so only its total time is known.
    unknown: bool,
}

struct Mark {
    phase: Phase,
    at: Instant,
    /// Set by the resolver when the DNS phase turned into the TCP phase.
    resolved: Option<Arc<OnceLock<Instant>>>,
}

impl Marks {
    fn change(&self, f: impl FnOnce(&mut Inner)) {
        f(&mut self.inner.lock().unwrap_or_else(|p| p.into_inner()));
        self.any.store(true, Ordering::Relaxed);
    }

    pub fn enter(&self, phase: Phase, at: Instant) {
        self.change(|m| {
            m.marks.push(Mark {
                phase,
                at,
                resolved: None,
            })
        });
    }

    /// Enters the DNS phase. It turns into the TCP phase at the time put into the result.
    pub fn enter_dns(&self, at: Instant) -> Arc<OnceLock<Instant>> {
        let resolved = Arc::<OnceLock<Instant>>::default();
        self.change(|m| {
            m.marks.push(Mark {
                phase: Phase::Dns,
                at,
                resolved: Some(resolved.clone()),
            })
        });
        resolved
    }

    pub fn unknown(&self) {
        self.change(|m| m.unknown = true);
    }

    /// The phases of the request that took `total` since `start`, whatever became of it.
    /// `first_byte`: when its headers arrived; the same as `total` if the body came with
    /// them. Forgets the marks, so it has to be called once for every request.
    pub fn take(&self, start: Instant, total: Duration, first_byte: Option<Duration>) -> Split {
        let received = first_byte.filter(|t| *t < total);
        let marked = self.any.load(Ordering::Relaxed);
        if !marked && received.is_none() {
            return Split::Plain;
        }
        let mut t = Times::new(start, total);
        if marked {
            self.any.store(false, Ordering::Relaxed);
            let mut m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
            let unknown = std::mem::take(&mut m.unknown);
            for m in m.marks.drain(..) {
                t.enter(m.phase, m.at);
                if let Some(at) = m.resolved.and_then(|r| r.get().copied()) {
                    t.enter(Phase::Tcp, at);
                }
            }
            if unknown {
                return Split::Unknown;
            }
        } else {
            t.enter(Phase::Wait, start);
        }
        if let Some(at) = received {
            t.enter(Phase::Receive, start + at);
        }
        Split::Known(t.finish())
    }
}

/// Adds up the time in each phase. A phase may be entered more than once, because
/// redirects are part of the request.
struct Times {
    now_in: Phase,
    /// Microseconds since `start`.
    since: u64,
    start: Instant,
    total_us: u64,
    us: [u64; PHASES],
    seen: u8,
}

impl Times {
    fn new(start: Instant, total: Duration) -> Self {
        Self {
            now_in: Phase::Wait,
            since: 0,
            start,
            total_us: total.as_micros() as u64,
            us: [0; PHASES],
            seen: 0,
        }
    }

    fn enter(&mut self, phase: Phase, at: Instant) {
        let at = at.saturating_duration_since(self.start).as_micros() as u64;
        // Without a mark, the time so far was the first exchange of a redirect. Before a
        // connection there was none: the few instructions until then belong to it.
        if self.seen != 0 || phase == Phase::Wait {
            self.close(at.clamp(self.since, self.total_us));
        }
        self.now_in = phase;
        self.seen |= 1 << phase as u8;
    }

    /// Whole microseconds since the start, so that rounding cannot change the sum.
    fn close(&mut self, at: u64) {
        self.us[self.now_in as usize] += at - self.since;
        self.since = at;
    }

    fn finish(mut self) -> PhaseTimes {
        self.close(self.total_us);
        PhaseTimes {
            us: self.us,
            seen: self.seen,
        }
    }
}

/// What is known about the phases of one request.
#[derive(Clone, Copy, Debug)]
pub enum Split {
    /// Only waited for the server. See [`Breakdown`].
    Plain,
    Known(PhaseTimes),
    Unknown,
}

/// Time of one request by phase, in microseconds. The sum is its latency.
#[derive(Clone, Copy, Debug)]
pub struct PhaseTimes {
    us: [u64; PHASES],
    seen: u8,
}

impl PhaseTimes {
    fn has(&self, p: Phase) -> bool {
        self.seen & (1 << p as u8) != 0
    }
}

/// Latencies fall into cells of a logarithmic grid with 16 steps per doubling, so a cell
/// is at most 6.25% wide. Its edges are also bucket edges of the latency histograms.
const STEPS: u64 = 16;

fn cell_of(us: u64) -> usize {
    if us < STEPS {
        return us as usize;
    }
    let k = us.ilog2() as u64;
    (STEPS * (k - 4) + (us >> (k - 4))) as usize
}

/// Lowest latency of a cell.
fn cell_start(i: usize) -> u64 {
    let i = i as u64;
    if i < STEPS {
        return i;
    }
    (STEPS + i % STEPS) << (i / STEPS - 1)
}

/// Requests of about the same latency.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Cell {
    pub count: u64,
    /// Sums in microseconds, by phase.
    pub us: [u64; PHASES],
}

impl Cell {
    fn add(&mut self, o: &Cell) {
        self.count += o.count;
        for (a, b) in self.us.iter_mut().zip(o.us) {
            *a += b;
        }
    }
}

/// Statistics of one phase, over the requests that went through it.
#[derive(Clone, Default)]
pub struct PhaseStat {
    /// Times above zero. Created by the first one: most phases are rare.
    pub hist: Option<Histogram<u64>>,
    /// All of them, zeros included.
    pub count: u64,
    pub sum_us: u64,
}

impl PhaseStat {
    fn hist(&mut self) -> &mut Histogram<u64> {
        self.hist.get_or_insert_with(small_hist)
    }

    fn record(&mut self, us: u64) {
        self.count += 1;
        self.sum_us += us;
        if us > 0 {
            let _ = self.hist().record(us);
        }
    }

    fn merge(&mut self, o: &PhaseStat) {
        self.count += o.count;
        self.sum_us += o.sum_us;
        if let Some(h) = &o.hist {
            let _ = self.hist().add(h);
        }
    }

    fn quantile_ms(&self, q: f64) -> f64 {
        let Some(h) = self.hist.as_ref().filter(|h| !h.is_empty()) else {
            return 0.0;
        };
        let zeros = self.count.saturating_sub(h.len());
        let rank = ((q * self.count as f64).ceil() as u64).clamp(1, self.count);
        if rank <= zeros {
            return 0.0;
        }
        h.value_at_quantile((rank - zeros) as f64 / h.len() as f64) as f64 / 1000.0
    }

    fn summary(&self, name: &str) -> PhaseSummary {
        PhaseSummary {
            phase: name.into(),
            count: self.count,
            mean_ms: self.sum_us as f64 / 1000.0 / self.count.max(1) as f64,
            p50_ms: self.quantile_ms(0.50),
            p99_ms: self.quantile_ms(0.99),
            max_ms: self.hist.as_ref().map_or(0.0, |h| h.max() as f64 / 1000.0),
        }
    }
}

fn small_hist() -> Histogram<u64> {
    let mut h = Histogram::new_with_max(65_535, 3).expect("valid histogram bounds");
    // Grows with the longest time seen.
    h.auto(true);
    h
}

/// What the latency histogram does not already say about the phases.
///
/// Most requests are plain: they reuse a connection, and the whole response arrives at
/// once, so their latency is the wait for the server. Nothing is recorded for them (it
/// would cost a few percent of the throughput); [`report`] finds them by taking all the
/// others out of the latency histogram.
#[derive(Clone, Default)]
pub struct Breakdown {
    /// Requests that opened a connection (or tried to) instead of reusing one.
    pub connects: u64,
    /// Plain requests that failed before a response.
    pub unanswered: u64,
    /// Latencies of all requests that are not plain, unknown ones included.
    pub other: Option<Histogram<u64>>,
    /// Phases of the requests that are not plain.
    pub phases: [PhaseStat; PHASES],
    /// The same requests by latency, see [`cell_of`]. Only as long as needed.
    pub cells: Vec<Cell>,
}

impl Breakdown {
    /// A request that is not plain. `latency_us` as in the latency histogram, `answered`:
    /// the response headers arrived, `split`: `None` if the phases are not known.
    pub fn record(&mut self, latency_us: u64, split: Option<&PhaseTimes>, answered: bool) {
        let _ = self.other.get_or_insert_with(small_hist).record(latency_us);
        let Some(s) = split else { return };
        self.connects += (s.has(Phase::Dns) || s.has(Phase::Tcp)) as u64;
        for (i, stat) in self.phases.iter_mut().enumerate() {
            if s.seen & (1 << i) != 0 {
                stat.record(s.us[i]);
            }
        }
        if answered && !s.has(Phase::Receive) {
            // The body arrived together with the headers: receiving took no extra time.
            self.phases[Phase::Receive as usize].count += 1;
        }
        let one = Cell { count: 1, us: s.us };
        self.cell(cell_of(latency_us)).add(&one);
    }

    /// Says that nothing is known about the requests in this latency histogram.
    pub fn unknown(latencies: &Histogram<u64>) -> Self {
        Self {
            other: Some(latencies.clone()),
            ..Default::default()
        }
    }

    /// Adds to the cell with this index. The index may come from an agent, so it is
    /// limited to what [`cell_of`] can return.
    pub fn cell(&mut self, i: usize) -> &mut Cell {
        let i = i.min(cell_of(u64::MAX));
        if i >= self.cells.len() {
            self.cells.resize(i + 1, Cell::default());
        }
        &mut self.cells[i]
    }

    pub fn merge(&mut self, o: &Breakdown) {
        self.connects += o.connects;
        self.unanswered += o.unanswered;
        if let Some(h) = &o.other {
            let _ = self.other.get_or_insert_with(small_hist).add(h);
        }
        for (a, b) in self.phases.iter_mut().zip(&o.phases) {
            a.merge(b);
        }
        if let Some(last) = o.cells.len().checked_sub(1) {
            self.cell(last);
        }
        for (a, b) in self.cells.iter_mut().zip(&o.cells) {
            a.add(b);
        }
    }

    /// Everything at or above the latency that leaves at least `share` of the requests.
    fn slowest(&self, share: f64) -> PhaseGroup {
        let all: u64 = self.cells.iter().map(|c| c.count).sum();
        let want = (all as f64 * share).ceil() as u64;
        let mut sum = Cell::default();
        let mut from = 0;
        for (i, c) in self.cells.iter().enumerate().rev() {
            if sum.count >= want {
                break;
            }
            if c.count > 0 {
                sum.add(c);
                from = cell_start(i);
            }
        }
        let ms = |us: u64| us as f64 / 1000.0 / sum.count.max(1) as f64;
        PhaseGroup {
            requests: sum.count,
            from_ms: from as f64 / 1000.0,
            mean_ms: ms(sum.us.iter().sum()),
            phase_ms: sum.us.map(ms),
        }
    }

    /// Adds the plain requests: everything in `latencies` that is not in `other`.
    fn add_plain(&mut self, latencies: &Histogram<u64>) {
        let mut plain = latencies.clone();
        if let Some(o) = &self.other {
            // Cannot fail: both histograms have the same precision, and every value in
            // `other` was recorded in `latencies` too.
            let _ = plain.subtract(o);
        }
        let mut sum_us = 0;
        for v in plain.iter_recorded() {
            let (value, count) = (v.value_iterated_to(), v.count_at_value());
            let us = plain.median_equivalent(value) * count;
            sum_us += us;
            let mut c = Cell {
                count,
                ..Default::default()
            };
            c.us[Phase::Wait as usize] = us;
            self.cell(cell_of(value)).add(&c);
        }
        let count = plain.len();
        self.phases[Phase::Receive as usize].count += count.saturating_sub(self.unanswered);
        self.phases[Phase::Wait as usize].merge(&PhaseStat {
            hist: Some(plain),
            count,
            sum_us,
        });
    }
}

/// Where the time of all requests in `latencies` went. `None` if it is not known for any.
pub fn report(latencies: &Histogram<u64>, b: Option<&Breakdown>) -> Option<PhaseReport> {
    let mut b = b.cloned().unwrap_or_default();
    b.add_plain(latencies);
    let all = b.slowest(1.0);
    (all.requests > 0).then(|| PhaseReport {
        connects: b.connects,
        phases: (b.phases.iter().zip(PHASE_NAMES))
            .map(|(p, n)| p.summary(n))
            .collect(),
        slowest: b.slowest(0.01),
        all,
    })
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PhaseSummary {
    /// One of [`PHASE_NAMES`].
    pub phase: String,
    /// Requests that went through this phase. The other values are about these only.
    pub count: u64,
    pub mean_ms: f64,
    pub p50_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
}

/// How a group of requests spent its time on average.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PhaseGroup {
    pub requests: u64,
    /// The group is every request that took at least this long.
    pub from_ms: f64,
    pub mean_ms: f64,
    /// Mean time in each phase, in the order of [`PHASE_NAMES`], over all requests of the
    /// group. A request without a phase counts as zero here, so the sum is `mean_ms`.
    pub phase_ms: [f64; PHASES],
}

/// Where the time went, for the report.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PhaseReport {
    /// Requests that opened a connection instead of reusing one.
    pub connects: u64,
    pub phases: Vec<PhaseSummary>,
    /// Every request whose phases are known. Requests sent through a proxy are missing.
    pub all: PhaseGroup,
    /// The slowest 1%, or a little more: requests of about the same latency stay together.
    pub slowest: PhaseGroup,
}

/// Rows of the latency heatmap: 4 steps per doubling, each made of 4 cells.
const ROW: usize = 4;

/// Counts the values of a latency histogram by heatmap row, lowest first.
pub fn heat_rows(h: &Histogram<u64>) -> Vec<(u16, u64)> {
    let mut rows: Vec<(u16, u64)> = Vec::new();
    for v in h.iter_recorded() {
        let row = (cell_of(v.value_iterated_to()) / ROW) as u16;
        match rows.last_mut() {
            Some((r, n)) if *r == row => *n += v.count_at_value(),
            _ => rows.push((row, v.count_at_value())),
        }
    }
    rows
}

/// Lowest latency of a heatmap row, in milliseconds.
pub fn heat_row_ms(row: u16) -> f64 {
    cell_start(row as usize * ROW) as f64 / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(parts: &[(Phase, u64)]) -> (u64, PhaseTimes) {
        let mut s = PhaseTimes {
            us: [0; PHASES],
            seen: 0,
        };
        for (p, us) in parts {
            s.us[*p as usize] = *us;
            s.seen |= 1 << *p as u8;
        }
        (s.us.iter().sum(), s)
    }

    #[test]
    fn cells_cover_every_latency_once() {
        for us in (0..5000).chain([1 << 20, (1 << 20) - 1, 3_600_000_000]) {
            let i = cell_of(us);
            assert!(cell_start(i) <= us && us < cell_start(i + 1), "{us}");
        }
        assert!(cell_of(u64::MAX) < 1000);
    }

    #[test]
    fn heat_rows_match_the_histogram() {
        let mut h = Histogram::<u64>::new_with_bounds(1, 3_600_000_000, 3).unwrap();
        let values: Vec<u64> = (1..40).map(|i| i * i * i * 37 + 1).collect();
        for v in &values {
            h.record(*v).unwrap();
        }
        let rows = heat_rows(&h);
        assert_eq!(rows.iter().map(|r| r.1).sum::<u64>(), values.len() as u64);
        for (row, n) in rows {
            let (from, to) = (heat_row_ms(row) * 1000.0, heat_row_ms(row + 1) * 1000.0);
            let real = values
                .iter()
                .filter(|v| (**v as f64) >= from - 0.5 && (**v as f64) < to - 0.5)
                .count();
            assert_eq!(n, real as u64, "{from} to {to}");
        }
    }

    #[test]
    fn missing_phases_are_not_zeros_and_the_slowest_are_explained() {
        let mut b = Breakdown::default();
        let mut latencies = Histogram::new_with_bounds(1, 3_600_000_000, 3).unwrap();
        for i in 0..1000 {
            // 1% open a connection, and that is what makes them slow.
            if i % 100 == 0 {
                let (us, s) = split(&[
                    (Phase::Tcp, 90_000),
                    (Phase::Tls, 5_000),
                    (Phase::Wait, 1_000),
                ]);
                b.record(us, Some(&s), true);
                latencies.record(us).unwrap();
            } else {
                latencies.record(1_000).unwrap();
            }
        }
        // Sent through a proxy: in the latencies, but in no phase.
        b.record(500_000, None, true);
        latencies.record(500_000).unwrap();
        let r = report(&latencies, Some(&b)).unwrap();
        assert_eq!(
            (r.connects, r.phases[1].count, r.phases[3].count),
            (10, 10, 1000)
        );
        // Averaged over the 10 that connected, not over all 1000.
        assert_eq!(r.phases[1].mean_ms, 90.0);
        assert_eq!(r.phases[0].count, 0);
        // Bodies that came with the headers: known, and zero.
        assert_eq!((r.phases[4].count, r.phases[4].p99_ms), (1000, 0.0));
        assert_eq!(r.slowest.requests, 10);
        assert_eq!(r.slowest.phase_ms, [0.0, 90.0, 5.0, 1.0, 0.0]);
        assert_eq!(r.all.requests, 1000);
        assert!((r.all.mean_ms - 1.95).abs() < 1e-9);
        // An older agent measured nothing.
        let none = Breakdown::unknown(&latencies);
        assert_eq!(report(&latencies, Some(&none)), None);
    }

    #[test]
    fn zeros_count_in_percentiles() {
        let mut p = PhaseStat {
            count: 90,
            ..Default::default()
        };
        for _ in 0..10 {
            p.record(1000);
        }
        assert_eq!(p.quantile_ms(0.5), 0.0);
        assert_eq!(p.quantile_ms(0.9), 0.0);
        assert_eq!(p.quantile_ms(0.99), 1.0);
    }

    #[test]
    fn phases_add_up_whatever_happened() {
        let t = Instant::now();
        let ms = Duration::from_millis;
        let known = |s: Split| match s {
            Split::Known(p) => p,
            other => panic!("{other:?}"),
        };
        let m = Marks::default();

        m.enter_dns(t).set(t + ms(20)).unwrap();
        m.enter(Phase::Tls, t + ms(50));
        // Stuck in the handshake until a timeout.
        let s = known(m.take(t, ms(1000), None));
        assert_eq!(s.us, [20_000, 30_000, 950_000, 0, 0]);
        assert!(!s.has(Phase::Wait));

        // Nothing is left for the next request.
        assert!(matches!(m.take(t, ms(5), Some(ms(5))), Split::Plain));
        assert!(matches!(m.take(t, ms(5), None), Split::Plain));
        let s = known(m.take(t, ms(5), Some(ms(3))));
        assert_eq!(s.us, [0, 0, 0, 3000, 2000]);

        // A redirect on an open connection, then a new connection.
        m.enter(Phase::Wait, t + ms(10));
        m.enter(Phase::Tcp, t + ms(10));
        m.enter(Phase::Wait, t + ms(14));
        let s = known(m.take(t, ms(20), Some(ms(19))));
        assert_eq!(s.us, [0, 4000, 0, 15_000, 1000]);

        m.unknown();
        assert!(matches!(m.take(t, ms(5), None), Split::Unknown));
        assert!(matches!(m.take(t, ms(5), None), Split::Plain));
    }
}
