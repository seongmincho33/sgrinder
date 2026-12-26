//! What the facts about a server mean: fixed rules, no AI.

use super::look::{CookieFacts, Place, SiteFacts};
use super::tls::Trust;
use super::{Checked, SiteResult};
use crate::discovery::flaws::FlawList;
use crate::discovery::hints::{self, Hint, HintId, Level};
use std::net::IpAddr;

const DAY: i64 = 86_400;

/// What usually listens on a port, and which finding it belongs to.
fn door(port: u16) -> (HintId, &'static str) {
    match port {
        21 => (HintId::RemoteOpen, "FTP"),
        23 => (HintId::TelnetOpen, "Telnet"),
        445 => (HintId::RemoteOpen, "SMB"),
        2375 => (HintId::DockerApiOpen, "Docker"),
        2379 => (HintId::AdminOpen, "etcd"),
        3389 => (HintId::RemoteOpen, "RDP"),
        5900 => (HintId::RemoteOpen, "VNC"),
        9200 => (HintId::DbOpen, "Elasticsearch"),
        10250 => (HintId::AdminOpen, "kubelet"),
        15672 => (HintId::AdminOpen, "RabbitMQ"),
        p => (
            HintId::DbOpen,
            crate::discovery::scan::connect_only(p).unwrap_or("?"),
        ),
    }
}

/// Whether a cookie looks like the one that keeps someone logged in.
fn is_login(c: &CookieFacts) -> bool {
    let n = c.name.to_ascii_lowercase();
    !n.contains("csrf")
        && !n.contains("xsrf")
        && ["sess", "sid", "auth", "token", "jwt"]
            .iter()
            .any(|k| n.contains(k))
}

pub fn judge(f: &SiteFacts, list: &FlawList, now: u64) -> SiteResult {
    let mut out: Vec<Hint> = vec![];
    let mut add = |id, level, detail: Option<String>| out.push(Hint { id, level, detail });
    let public = f.place == Some(Place::Public);
    let check_if = |yes: bool| if yes { Level::Check } else { Level::Note };

    // Between containers these are normal, and on one's own computer a firewall may be in
    // the way for everyone else.
    let level = check_if(f.place == Some(Place::Private));
    let mut doors: Vec<(HintId, Vec<String>)> = vec![];
    for (id, name) in f.doors.iter().flatten().map(|p| {
        let (id, name) = door(*p);
        (id, format!("{name} {p}"))
    }) {
        match doors.iter_mut().find(|(i, _)| *i == id) {
            Some((_, names)) => names.push(name),
            None => doors.push((id, vec![name])),
        }
    }
    for (id, names) in doors {
        add(id, level, Some(names.join(", ")));
    }

    if f.web.is_some() && !f.https {
        add(HintId::PlainHttp, check_if(public), None);
    }
    if let Some(t) = &f.tls {
        let mut expired = false;
        if let Some((from, to)) = t.valid {
            let left = to - now as i64;
            // Automatic renewal happens well before this.
            let soon = (21 * DAY).min((to - from) / 4);
            let day = humantime::format_rfc3339_seconds(
                std::time::UNIX_EPOCH + std::time::Duration::from_secs(to.max(0) as u64),
            )
            .to_string();
            let day = day.split('T').next().map(str::to_string);
            if left < 0 {
                expired = true;
                add(HintId::CertExpired, Level::Check, day);
            } else if left < soon {
                add(HintId::CertExpiring, Level::Check, day);
            }
        }
        match t.trust {
            Trust::WrongName => add(HintId::CertName, Level::Check, None),
            // Normal for an internal server, as long as someone knows about it.
            Trust::Untrusted if !expired => {
                add(HintId::CertUntrusted, check_if(public), None);
            }
            _ => {}
        }
        if !t.old.is_empty() {
            add(HintId::OldTls, Level::Check, Some(t.old.join(", ")));
        }
    }

    // Many servers leave these headers out of error pages.
    let web = f.web.as_ref().filter(|w| (200..400).contains(&w.status));
    if let Some(w) = web {
        let by_name = reqwest::Url::parse(&f.origin)
            .ok()
            .and_then(|u| u.host_str().map(|h| h.trim_matches(['[', ']']).to_string()))
            .is_some_and(|h| h.parse::<IpAddr>().is_err());
        let missing: Vec<&str> = [
            // Browsers ignore it for bare addresses.
            (f.https && by_name && !w.hsts, "Strict-Transport-Security"),
            (!w.nosniff, "X-Content-Type-Options"),
            (w.html && !w.csp, "Content-Security-Policy"),
            (w.html && !w.framing, "X-Frame-Options"),
        ]
        .into_iter()
        .filter_map(|(m, n)| m.then_some(n))
        .collect();
        if !missing.is_empty() {
            add(
                HintId::MissingHeaders,
                Level::Note,
                Some(missing.join(", ")),
            );
        }
    }
    if let Some(w) = &f.web {
        let bare: Vec<(&CookieFacts, String)> = w
            .cookies
            .iter()
            .filter_map(|c| {
                let marks: Vec<&str> = [
                    (!c.http_only, "HttpOnly"),
                    // Over plain HTTP the mark would only break the cookie.
                    (f.https && !c.secure, "Secure"),
                ]
                .into_iter()
                .filter_map(|(m, n)| m.then_some(n))
                .collect();
                (!marks.is_empty()).then(|| (c, format!("{} ({})", c.name, marks.join(", "))))
            })
            .collect();
        if !bare.is_empty() {
            let names: Vec<&str> = bare.iter().take(5).map(|(_, s)| s.as_str()).collect();
            add(
                HintId::CookieFlags,
                check_if(bare.iter().any(|(c, _)| is_login(c))),
                Some(names.join(", ")),
            );
        }
    }

    let flaws = f
        .service
        .as_ref()
        .map(|s| s.reports(list))
        .unwrap_or_default();
    if let Some(s) = &f.service {
        out.extend(hints::hints(s, &flaws));
    }
    out.sort_by_key(|h| h.level != Level::Check);
    SiteResult {
        origin: f.origin.clone(),
        address: f.address.clone(),
        place: f.place,
        error: f.error.clone(),
        checked: Checked {
            doors: f.doors.is_some(),
            encryption: f.tls.is_some() || f.web.is_some(),
            web: web.is_some(),
            version: !flaws.is_empty(),
        },
        findings: out,
        flaws,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: u64 = 1_800_000_000;

    fn found(over: serde_json::Value) -> Vec<(HintId, Level, String)> {
        let mut v = json!({
            "origin": "https://shop.test", "address": "10.0.1.7", "place": "private",
            "error": null, "doors": [], "https": true, "service": null,
            "tls": { "version": "TLSv1.3", "old": [], "valid": [NOW as i64 - 60 * DAY, NOW as i64 + 300 * DAY], "trust": "ok" },
            "web": { "status": 200, "html": true, "hsts": true, "nosniff": true, "csp": true, "framing": true, "cookies": [] },
        });
        for (k, x) in over.as_object().unwrap() {
            v[k] = x.clone();
        }
        let f: SiteFacts = serde_json::from_value(v).unwrap();
        judge(&f, &FlawList::built_in(), NOW)
            .findings
            .into_iter()
            .map(|h| (h.id, h.level, h.detail.unwrap_or_default()))
            .collect()
    }

    fn cert(left_days: i64, life_days: i64, trust: &str) -> serde_json::Value {
        let to = NOW as i64 + left_days * DAY;
        json!({ "tls": { "version": null, "old": [], "valid": [to - life_days * DAY, to], "trust": trust } })
    }

    #[test]
    fn a_tidy_server_has_no_findings() {
        assert!(found(json!({})).is_empty());
    }

    #[test]
    fn open_ports_are_grouped() {
        let doors = json!({ "doors": [3306, 6379, 3389] });
        assert_eq!(
            found(doors),
            [
                (
                    HintId::DbOpen,
                    Level::Check,
                    "MySQL 3306, Redis 6379".into()
                ),
                (HintId::RemoteOpen, Level::Check, "RDP 3389".into()),
            ]
        );
        let docker = found(json!({ "place": "docker", "doors": [5432] }));
        assert_eq!(docker[0].1, Level::Note);
    }

    #[test]
    fn certificates() {
        let one = |v| {
            let f = found(v);
            assert!(f.len() <= 1, "{f:?}");
            f.into_iter().next().map(|x| (x.0, x.1))
        };
        assert_eq!(
            one(cert(-1, 90, "untrusted")),
            Some((HintId::CertExpired, Level::Check))
        );
        assert_eq!(
            one(cert(10, 90, "ok")),
            Some((HintId::CertExpiring, Level::Check))
        );
        // A certificate that only ever lives for a week.
        assert_eq!(one(cert(4, 7, "ok")), None);
        assert_eq!(
            one(cert(100, 365, "wrong_name")),
            Some((HintId::CertName, Level::Check))
        );
        assert_eq!(
            one(cert(100, 365, "untrusted")),
            Some((HintId::CertUntrusted, Level::Note))
        );
    }

    #[test]
    fn headers_and_cookies() {
        let web = |status: u16, cookie: &str| {
            json!({ "web": { "status": status, "html": false, "hsts": false, "nosniff": false, "csp": false, "framing": false,
                "cookies": [{ "name": cookie, "http_only": false, "secure": true }] } })
        };
        assert_eq!(
            found(web(200, "XSRF-TOKEN")),
            [
                (
                    HintId::MissingHeaders,
                    Level::Note,
                    "Strict-Transport-Security, X-Content-Type-Options".into()
                ),
                (
                    HintId::CookieFlags,
                    Level::Note,
                    "XSRF-TOKEN (HttpOnly)".into()
                ),
            ]
        );
        // Nothing is said about the headers of an error page.
        assert_eq!(
            found(web(404, "JSESSIONID")),
            [(
                HintId::CookieFlags,
                Level::Check,
                "JSESSIONID (HttpOnly)".into()
            )]
        );
    }
}
