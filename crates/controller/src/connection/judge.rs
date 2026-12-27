//! What the walk and the tries mean together.

use super::{Code, Path, State, Try};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// From good to bad.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    Good,
    /// Connected, with something worth a look.
    Warn,
    /// Always answers, but some tries take far longer than the others.
    Uneven,
    /// Works sometimes.
    Flaky,
    Fail,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Steady {
    pub tries: usize,
    pub failed: usize,
    /// What went wrong, and how often.
    pub reasons: BTreeMap<Code, usize>,
    /// Of the tries that worked, in ms.
    pub fastest_ms: Option<f64>,
    pub median_ms: Option<f64>,
    pub slowest_ms: Option<f64>,
    /// Tries that took far longer than usual.
    pub slow: usize,
    /// Packets sent again in all tries. `None`: the agent's system doesn't tell.
    pub resent: Option<u32>,
}

/// Tries needed before "uneven" can be said.
const ENOUGH: usize = 10;
/// One slow try can be chance.
const SLOW_TRIES: usize = 2;

/// Above this a try counts as slow. The fixed part keeps fast servers, where 2 or 6 ms
/// makes no difference to anyone, from being called uneven.
fn slow_from(median: f64) -> f64 {
    (median * 3.0).max(median + 100.0)
}

pub fn steady(tries: &[Try]) -> Option<Steady> {
    if tries.is_empty() {
        return None;
    }
    let mut reasons = BTreeMap::new();
    for c in tries.iter().filter_map(|t| t.code) {
        *reasons.entry(c).or_insert(0) += 1;
    }
    let good = tries.iter().filter(|t| t.code.is_none());
    let mut took: Vec<f64> = good.map(|t| t.total_ms).collect();
    took.sort_by(f64::total_cmp);
    let n = took.len();
    let median = (n > 0).then(|| (took[(n - 1) / 2] + took[n / 2]) / 2.0);
    let limit = median.map_or(f64::MAX, slow_from);
    let counted = tries.iter().filter_map(|t| t.resent);
    Some(Steady {
        tries: tries.len(),
        failed: tries.len() - n,
        reasons,
        fastest_ms: took.first().copied(),
        median_ms: median,
        slowest_ms: took.last().copied(),
        slow: took.iter().filter(|t| **t > limit).count(),
        resent: counted.fold(None, |sum, n| Some(sum.unwrap_or(0) + n)),
    })
}

/// `None` while the walk is not complete.
pub fn verdict(p: &Path, steady: Option<&Steady>) -> Option<Verdict> {
    let bad = p.stages.iter().find(|s| s.state == State::Fail);
    if p.stages.len() < super::Step::ALL.len() && bad.is_none() {
        return None;
    }
    let (failed, tries) = steady.map_or((0, 0), |s| (s.failed, s.tries));
    Some(match bad {
        // The tries can tell whether it always happens, but not for a wrong certificate
        // or page, which they don't look at.
        Some(s) if !s.code.repeats() || failed == tries => Verdict::Fail,
        Some(_) => Verdict::Flaky,
        None if failed > 0 => Verdict::Flaky,
        None if steady.is_some_and(|s| s.tries >= ENOUGH && s.slow >= SLOW_TRIES) => {
            Verdict::Uneven
        }
        None if p.stages.iter().any(|s| s.state == State::Warn) => Verdict::Warn,
        None => Verdict::Good,
    })
}

#[cfg(test)]
mod tests {
    use super::super::{Stage, Step};
    use super::*;

    fn walk(codes: [Code; 5]) -> Path {
        let stages = Step::ALL.into_iter().zip(codes);
        Path {
            stages: stages.map(|(s, c)| Stage::new(s, c)).collect(),
            ..Default::default()
        }
    }

    fn tries(ms: &[f64], failed: usize) -> Option<Steady> {
        let ok = ms.iter().map(|ms| Try {
            total_ms: *ms,
            resent: Some(1),
            ..Default::default()
        });
        let bad = (0..failed).map(|_| Try {
            code: Some(Code::Refused),
            ..Default::default()
        });
        steady(&ok.chain(bad).collect::<Vec<_>>())
    }

    const GOOD: [Code; 5] = [Code::Ok, Code::Ok, Code::Plain, Code::Ok, Code::Look];

    #[test]
    fn numbers_match_known_values() {
        let s = tries(&[4.0, 1.0, 3.0, 2.0], 2).unwrap();
        assert_eq!((s.tries, s.failed, s.reasons[&Code::Refused]), (6, 2, 2));
        assert_eq!(s.median_ms, Some(2.5));
        assert_eq!((s.fastest_ms, s.slowest_ms), (Some(1.0), Some(4.0)));
        assert_eq!(s.resent, Some(4));
        assert_eq!(steady(&[]), None);
        assert_eq!(tries(&[], 3).unwrap().median_ms, None);
    }

    #[test]
    fn verdicts() {
        let v = |codes, s: Option<Steady>| verdict(&walk(codes), s.as_ref()).unwrap();
        let even = [5.0; 20];
        assert_eq!(v(GOOD, tries(&even, 0)), Verdict::Good);
        assert_eq!(v(GOOD, tries(&even, 1)), Verdict::Flaky);
        let mut uneven = even;
        uneven[3] = 300.0;
        assert_eq!(v(GOOD, tries(&uneven, 0)), Verdict::Good, "once is chance");
        uneven[9] = 300.0;
        assert_eq!(v(GOOD, tries(&uneven, 0)), Verdict::Uneven);

        use Code::*;
        let refused = [Ok, Refused, NotReached, NotReached, NotReached];
        assert_eq!(v(refused, tries(&[], 5)), Verdict::Fail);
        // It worked a moment later: not down, but coming and going.
        assert_eq!(v(refused, tries(&even, 0)), Verdict::Flaky);
        // The tries ignore certificates, so their success changes nothing.
        let cert = [Ok, Ok, CertDates, Ok, Look];
        assert_eq!(v(cert, tries(&even, 0)), Verdict::Fail);
        let login = [Ok, Ok, Plain, NeedsLogin, NotReached];
        assert_eq!(v(login, tries(&even, 0)), Verdict::Warn);
        let mut half = walk(GOOD);
        half.stages.truncate(2);
        assert_eq!(verdict(&half, None), None);
    }
}
