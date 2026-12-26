//! Compares the version a server tells about itself with publicly known flaws (CVEs).
//!
//! Only versions are compared, on the controller. No request is made to find out whether a
//! flaw is really there, and nothing about the servers found leaves this computer. The
//! list is built in; a person can fetch a newer one, which downloads the whole public file
//! and says nothing about what was found.
//!
//! A match is a reason to check, not a finding: Linux distributions fix flaws without
//! changing the version number, and many flaws need a certain setting. No match doesn't
//! mean safe either: the list starts in 2020 and covers a few common programs.
//!
//! Data: Bitnami Vulnerability Database (Apache License 2.0, © Broadcom), as published by
//! OSV.dev. Refresh the built-in copy with
//! `cargo run -p sgrinder-controller --example update_known_flaws`.

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::io::Read;

pub const SOURCE: &str = "https://storage.googleapis.com/osv-vulnerabilities/Bitnami/all.zip";
/// Largest file accepted from there. It had 11 MB at the end of 2026.
pub const MAX_DOWNLOAD: usize = 64 << 20;
const BUILT_IN: &str = include_str!("../../data/known-flaws.json");
/// Listed with full details; the rest is only counted.
const SHOWN: usize = 20;

/// (name in the data, name shown). Only programs that tell their version in a normal
/// answer, and whose version numbers in the data match those of the makers.
const PRODUCTS: [(&str, &str); 6] = [
    ("nginx", "nginx"),
    ("apache", "Apache"),
    ("php", "PHP"),
    ("tomcat", "Tomcat"),
    ("elasticsearch", "Elasticsearch"),
    ("wordpress", "WordPress"),
];

/// A program that named itself and its version.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Software {
    /// As in [`PRODUCTS`].
    pub product: String,
    pub version: String,
    /// The Linux distribution it was packaged by, if it says so.
    #[serde(default)]
    pub distro: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Low,
    Medium,
    High,
    Critical,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Span {
    from: String,
    /// First version without the flaw.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fixed: Option<String>,
    /// Or the last version with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Entry {
    id: String,
    severity: Severity,
    summary: String,
    /// On the US government's list of flaws used in real attacks.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    exploited: bool,
    spans: Vec<Span>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FlawList {
    /// Day of the newest entry, `YYYY-MM-DD`.
    pub date: String,
    products: BTreeMap<String, Vec<Entry>>,
}

/// One known flaw that this version may have.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Flaw {
    pub id: String,
    pub severity: Severity,
    pub summary: String,
    pub exploited: bool,
    pub fixed: Option<String>,
}

/// What the list says about one program.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Report {
    pub name: String,
    pub version: String,
    pub distro: Option<String>,
    /// How many known flaws list this version.
    pub total: usize,
    pub exploited: usize,
    pub worst: Option<Severity>,
    /// A version that no entry lists. A newer one from another branch may be listed again.
    pub fixed_in: Option<String>,
    /// The most serious ones first.
    pub flaws: Vec<Flaw>,
}

impl FlawList {
    pub fn built_in() -> Self {
        serde_json::from_str(BUILT_IN).expect("the built-in list is valid")
    }

    /// A list saved earlier. `None` when it is damaged.
    pub fn parse(text: &[u8]) -> Option<Self> {
        let l: Self = serde_json::from_slice(text).ok()?;
        (!l.products.is_empty()).then_some(l)
    }

    /// Reads the public file: a zip with one OSV document per flaw.
    pub fn from_osv_zip(bytes: &[u8]) -> Result<Self, String> {
        let bad = |e: &dyn std::fmt::Display| format!("The downloaded file can't be read: {e}");
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| bad(&e))?;
        let mut date = String::new();
        let mut products: BTreeMap<String, Vec<Entry>> = BTreeMap::new();
        for i in 0..zip.len() {
            let mut text = vec![];
            zip.by_index(i)
                .map_err(|e| bad(&e))?
                .take(4 << 20)
                .read_to_end(&mut text)
                .map_err(|e| bad(&e))?;
            let Ok(doc) = serde_json::from_slice::<Osv>(&text) else {
                continue;
            };
            let day = doc.published.get(..10).unwrap_or_default();
            if day > date.as_str() {
                date = day.to_string();
            }
            if doc.withdrawn.is_some() {
                continue;
            }
            for (product, entry) in doc.entries() {
                products.entry(product).or_default().push(entry);
            }
        }
        if products.len() < PRODUCTS.len() {
            return Err(bad(&"entries are missing"));
        }
        for list in products.values_mut() {
            list.sort_by(|a, b| a.id.cmp(&b.id));
        }
        Ok(Self { date, products })
    }

    pub fn report(&self, s: &Software) -> Option<Report> {
        let (_, name) = PRODUCTS.iter().find(|(p, _)| *p == s.product)?;
        let version = Version::parse(&s.version)?;
        let list = self.products.get(&s.product)?;
        let mut flaws: Vec<Flaw> = list
            .iter()
            .filter_map(|e| {
                let span = e.spans.iter().find(|r| r.contains(&version))?;
                Some(Flaw {
                    id: e.id.clone(),
                    severity: e.severity,
                    summary: e.summary.clone(),
                    exploited: e.exploited,
                    fixed: span.fixed.clone(),
                })
            })
            .collect();
        flaws.sort_by(|a, b| {
            (b.exploited, b.severity, &b.id).cmp(&(a.exploited, a.severity, &a.id))
        });
        let report = Report {
            name: name.to_string(),
            version: s.version.clone(),
            distro: s.distro.clone(),
            total: flaws.len(),
            exploited: flaws.iter().filter(|f| f.exploited).count(),
            worst: flaws.iter().map(|f| f.severity).max(),
            fixed_in: free_from(list, version),
            flaws: flaws.into_iter().take(SHOWN).collect(),
        };
        Some(report)
    }
}

/// Follows the fixes upwards until a version that no entry lists. `None`: already there, or
/// a flaw has no fix.
fn free_from(list: &[Entry], start: Version) -> Option<String> {
    let mut at = (start, None);
    loop {
        let hit: Vec<&Span> = list
            .iter()
            .filter_map(|e| e.spans.iter().find(|r| r.contains(&at.0)))
            .collect();
        if hit.is_empty() {
            return at.1;
        }
        let fixes: Option<Vec<(Version, &String)>> = hit
            .iter()
            .map(|r| r.fixed.as_ref().and_then(|f| Some((Version::parse(f)?, f))))
            .collect();
        let (v, text) = fixes?.into_iter().max_by(|a, b| a.0.cmp(&b.0))?;
        at = (v, Some(text.clone()));
    }
}

impl Span {
    fn contains(&self, v: &Version) -> bool {
        let at = |s: &String| Version::parse(s).map(|x| v.cmp(&x));
        let after = at(&self.from).is_some_and(|o| o != Ordering::Less);
        let before = match (&self.fixed, &self.last) {
            (Some(f), _) => at(f) == Some(Ordering::Less),
            (None, Some(l)) => at(l).is_some_and(|o| o != Ordering::Greater),
            // Without an end it says nothing about which versions are fine.
            (None, None) => false,
        };
        after && before
    }
}

/// `1.18.0`, `7.4.3-4ubuntu2.18` (= 7.4.3) or `11.0.0-M1` (before 11.0.0).
#[derive(Clone, Debug, PartialEq, Eq)]
struct Version {
    numbers: [u32; 4],
    preview: bool,
}

impl Version {
    fn parse(s: &str) -> Option<Self> {
        let end = s
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(s.len());
        let (digits, rest) = s.split_at(end);
        let mut numbers = [0; 4];
        for (i, part) in digits.trim_end_matches('.').split('.').enumerate() {
            *numbers.get_mut(i)? = part.parse().ok()?;
        }
        let rest = rest.trim_start_matches(['-', '.']).to_ascii_lowercase();
        let preview = ["m", "rc", "alpha", "beta", "dev"].iter().any(|p| {
            rest.strip_prefix(p)
                .is_some_and(|r| r.is_empty() || r.starts_with(|c: char| !c.is_ascii_alphabetic()))
        });
        Some(Self { numbers, preview })
    }
}

impl Ord for Version {
    fn cmp(&self, o: &Self) -> Ordering {
        (self.numbers, !self.preview).cmp(&(o.numbers, !o.preview))
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

// ── what a server says about itself ────────────────────────────────────

/// Reads names and versions from headers such as `Apache/2.4.41 (Ubuntu) PHP/7.4.3`.
pub fn from_header(text: &str) -> Vec<Software> {
    let distro = [
        "Ubuntu",
        "Debian",
        "CentOS",
        "Red Hat",
        "Fedora",
        "Rocky",
        "AlmaLinux",
    ]
    .into_iter()
    .find(|d| text.to_ascii_lowercase().contains(&d.to_ascii_lowercase()));
    text.split([' ', ','])
        .filter_map(|word| {
            let (name, version) = word.split_once('/')?;
            let product = match name {
                "nginx" => "nginx",
                "Apache" => "apache",
                "PHP" => "php",
                _ => return None,
            };
            software(product, version, distro)
        })
        .collect()
}

/// Reads versions that a page shows anyway: Tomcat's own pages, WordPress' generator tag
/// and the greeting of Elasticsearch.
pub fn from_page(body: &[u8]) -> Vec<Software> {
    let text = String::from_utf8_lossy(&body[..body.len().min(64 << 10)]);
    let after = |mark: &str, product: &str| {
        let i = text.find(mark)? + mark.len();
        let rest = text[i..].split(['<', '"', '\'', ' ']).next()?;
        software(product, rest, None)
    };
    let mut out: Vec<Software> = [
        after("Apache Tomcat/", "tomcat"),
        after("content=\"WordPress ", "wordpress"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if text.contains("You Know, for Search") {
        let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
        // OpenSearch greets the same way, with its own version numbers.
        if v["version"]["distribution"].is_null() {
            let number = v["version"]["number"].as_str();
            out.extend(number.and_then(|n| software("elasticsearch", n, None)));
        }
    }
    out
}

fn software(product: &str, version: &str, distro: Option<&str>) -> Option<Software> {
    let ok = version.starts_with(|c: char| c.is_ascii_digit())
        && version.contains('.')
        && version.len() <= 40
        && Version::parse(version).is_some();
    ok.then(|| Software {
        product: product.into(),
        version: version.into(),
        distro: distro.map(Into::into),
    })
}

/// Adds what isn't known yet.
pub fn merge(into: &mut Vec<Software>, more: Vec<Software>) {
    for s in more {
        if !into.iter().any(|x| x.product == s.product) {
            into.push(s);
        }
    }
}

// ── the public file ────────────────────────────────────────────────────

#[derive(Deserialize)]
struct Osv {
    id: String,
    #[serde(default)]
    published: String,
    withdrawn: Option<String>,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    details: String,
    #[serde(default)]
    affected: Vec<Affected>,
    #[serde(default)]
    references: Vec<Reference>,
    #[serde(default)]
    database_specific: Extra,
}

#[derive(Deserialize)]
struct Affected {
    package: Package,
    #[serde(default)]
    ranges: Vec<OsvRange>,
}

#[derive(Deserialize)]
struct Package {
    name: String,
}

#[derive(Deserialize)]
struct OsvRange {
    #[serde(default)]
    events: Vec<BTreeMap<String, String>>,
}

#[derive(Deserialize)]
struct Reference {
    #[serde(default)]
    url: String,
}

#[derive(Deserialize, Default)]
struct Extra {
    severity: Option<String>,
}

impl Osv {
    fn entries(&self) -> Vec<(String, Entry)> {
        let id = std::iter::once(&self.id)
            .chain(&self.aliases)
            .find(|a| a.starts_with("CVE-"));
        let severity = match self.database_specific.severity.as_deref() {
            Some("Critical") => Severity::Critical,
            Some("High") => Severity::High,
            Some("Medium") => Severity::Medium,
            Some("Low") => Severity::Low,
            _ => return vec![],
        };
        let Some(id) = id else { return vec![] };
        let text = if self.summary.is_empty() {
            &self.details
        } else {
            &self.summary
        };
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        let mut summary: String = text.chars().take(140).collect();
        if summary.len() < text.len() {
            summary.push('…');
        }
        self.affected
            .iter()
            .filter(|a| PRODUCTS.iter().any(|(p, _)| *p == a.package.name))
            .filter_map(|a| {
                let mut spans: Vec<Span> = vec![];
                for (kind, v) in a.ranges.iter().flat_map(|r| &r.events).flatten() {
                    match (kind.as_str(), spans.last_mut()) {
                        ("introduced", _) => spans.push(Span {
                            from: v.clone(),
                            fixed: None,
                            last: None,
                        }),
                        ("fixed", Some(s)) => s.fixed = Some(v.clone()),
                        ("last_affected", Some(s)) => s.last = Some(v.clone()),
                        _ => {}
                    }
                }
                (!spans.is_empty()).then(|| {
                    let entry = Entry {
                        id: id.clone(),
                        severity,
                        summary: summary.clone(),
                        exploited: self.references.iter().any(|r| {
                            r.url.contains("cisa.gov/known-exploited") && r.url.contains(id)
                        }),
                        spans,
                    };
                    (a.package.name.clone(), entry)
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(text: &str) -> Software {
        from_header(text).remove(0)
    }

    #[test]
    fn reads_what_servers_say() {
        let got = from_header("Apache/2.4.41 (Ubuntu) OpenSSL/1.1.1f PHP/7.4.3-4ubuntu2.18");
        let names: Vec<_> = got.iter().map(|s| s.product.as_str()).collect();
        assert_eq!(names, ["apache", "php"]);
        assert_eq!(got[0].distro.as_deref(), Some("Ubuntu"));
        for quiet in [
            "nginx",
            "Apache-Coyote/1.1",
            "Apache",
            "AirTunes/845.5.1",
            "PHP/x.y",
        ] {
            assert!(from_header(quiet).is_empty(), "{quiet}");
        }
        let page = |s: &str| {
            let v = from_page(s.as_bytes());
            v.first().map(|s| format!("{} {}", s.product, s.version))
        };
        assert_eq!(
            page("<title>Apache Tomcat/9.0.30</title>").as_deref(),
            Some("tomcat 9.0.30")
        );
        assert_eq!(
            page(r#"<meta name="generator" content="WordPress 6.1.1" />"#).as_deref(),
            Some("wordpress 6.1.1")
        );
        let es = r#"{"version":{"number":"7.9.0"},"tagline":"You Know, for Search"}"#;
        assert_eq!(page(es).as_deref(), Some("elasticsearch 7.9.0"));
        let os = r#"{"version":{"number":"2.9.0","distribution":"opensearch"},"tagline":"You Know, for Search"}"#;
        assert_eq!(page(os), None);
    }

    #[test]
    fn orders_versions() {
        let v = |s| Version::parse(s).unwrap();
        assert!(v("1.9.0") < v("1.18.0"));
        assert!(v("6.1") == v("6.1.0"));
        assert!(v("7.4.3-4ubuntu2.18") == v("7.4.3"));
        assert!(v("11.0.0-M1") < v("11.0.0"));
        assert!(Version::parse("latest").is_none());
    }

    #[test]
    fn finds_known_flaws_in_the_built_in_list() {
        let l = FlawList::built_in();
        assert!(l.date.as_str() >= "2026-12-01");
        let has = |s: &str, id: &str| {
            let r = l.report(&one(s)).unwrap();
            r.flaws.iter().any(|f| f.id == id)
        };
        assert!(has("Apache/2.4.49", "CVE-2021-41773"));
        assert!(!has("Apache/2.4.48", "CVE-2021-41773"));
        assert!(!has("Apache/2.4.51", "CVE-2021-41773"));
        let r = l.report(&one("nginx/1.18.0 (Ubuntu)")).unwrap();
        assert!(r.total > 0 && r.worst >= Some(Severity::High));
        // Nothing in the list applies to the version it suggests.
        let next = format!("nginx/{}", r.fixed_in.unwrap());
        let r = l.report(&one(&next)).unwrap();
        assert_eq!((r.total, r.worst, r.fixed_in), (0, None, None));
        // Flaws used in real attacks come first.
        let r = l.report(&one("Apache/2.4.49")).unwrap();
        assert!(r.exploited > 0 && r.flaws[0].exploited);
    }

    #[test]
    fn refuses_a_file_that_is_something_else() {
        assert!(FlawList::from_osv_zip(b"<html>").is_err());
        assert!(FlawList::parse(b"{}").is_none());
    }
}
