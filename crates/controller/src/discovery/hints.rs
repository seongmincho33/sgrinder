//! Security hints: things a person may want to check, read off what a scan sees anyway.
//!
//! Fixed rules, no AI and no extra requests. A hint never says that something *is* a hole:
//! an open port may well be intended, and no hint does not mean safe. Services only this
//! computer can reach get none.

use super::flaws::{Report, Severity};
use super::{Reach, Service};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// Worth checking soon.
    Check,
    /// Good to know.
    Note,
}

/// The web UI has a title, a reason and a way to close it for every id.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HintId {
    DockerApiOpen,
    TelnetOpen,
    DbOpen,
    SearchOpen,
    ActuatorOpen,
    DirectoryListing,
    ApiDocsVisible,
    VersionVisible,
    OldVersion,
    // Only from a security check of a tested server (`crate::security`).
    RemoteOpen,
    AdminOpen,
    PlainHttp,
    CertExpired,
    CertExpiring,
    CertName,
    CertUntrusted,
    OldTls,
    MissingHeaders,
    CookieFlags,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Hint {
    pub id: HintId,
    pub level: Level,
    /// What exactly was seen: a product name, a version, page names.
    pub detail: Option<String>,
}

impl Hint {
    /// For the AI tools.
    pub fn about(&self) -> &'static str {
        match self.id {
            HintId::DockerApiOpen => "The unencrypted Docker API port is open. If it is the Docker API, anyone who reaches it can control the computer",
            HintId::TelnetOpen => "The Telnet port is open. Telnet sends passwords unencrypted",
            HintId::DbOpen => "A database port can be reached over the network. The scan did not try to log in",
            HintId::SearchOpen => "Port 9200 (Elasticsearch/OpenSearch) answers without a login",
            HintId::ActuatorOpen => "Spring Boot management pages that can reveal settings or memory are listed without a login",
            HintId::DirectoryListing => "The home page looks like a list of the server's files",
            HintId::ApiDocsVisible => "The API documentation can be read without a login. Fine for development, often unwanted in production",
            HintId::VersionVisible => "The server tells its exact version, which makes known flaws easier to look up",
            HintId::OldVersion => "Publicly known flaws list the version this server tells. It may be patched anyway (Linux distributions keep the number), so check, and update if needed",
            HintId::RemoteOpen => "A port for remote control or file sharing (FTP, SMB, remote desktop, VNC) can be reached over the network. No login was tried",
            HintId::AdminOpen => "A management port of the infrastructure (etcd, kubelet, RabbitMQ) can be reached over the network. Nothing was sent to it",
            HintId::PlainHttp => "The server is used over unencrypted HTTP, so anyone on the way can read passwords and data",
            HintId::CertExpired => "The HTTPS certificate has expired, so browsers and apps show a warning or refuse to connect",
            HintId::CertExpiring => "The HTTPS certificate expires soon and doesn't seem to have been renewed yet",
            HintId::CertName => "The HTTPS certificate is for another name than the one the test uses",
            HintId::CertUntrusted => "The agent's computer doesn't trust the HTTPS certificate: self-signed, from an internal authority, or an incomplete chain",
            HintId::OldTls => "The server still accepts TLS 1.0 or 1.1, outdated versions of HTTPS encryption",
            HintId::MissingHeaders => "Response headers that make browsers safer are missing. They are an extra layer, not a hole by themselves",
            HintId::CookieFlags => "The server sets cookies without the HttpOnly or Secure mark. It matters most for login cookies",
        }
    }
}

/// Actuator pages that show settings, memory or internals, or that change something.
const SENSITIVE_ACTUATOR: [&str; 9] = [
    "env",
    "heapdump",
    "threaddump",
    "configprops",
    "beans",
    "mappings",
    "loggers",
    "shutdown",
    "logfile",
];

pub fn hints(s: &Service, reports: &[Report]) -> Vec<Hint> {
    if s.reach == Reach::LocalOnly {
        return vec![];
    }
    let mut out = vec![];
    let mut add = |id, level, detail: Option<String>| {
        // Between containers, or when it can't be told who reaches it, only a note.
        let level = if s.reach == Reach::Network {
            level
        } else {
            Level::Note
        };
        out.push(Hint { id, level, detail })
    };
    let ok = s.status.is_some_and(|c| (200..300).contains(&c));
    match s.port {
        2375 => add(HintId::DockerApiOpen, Level::Check, None),
        23 => add(HintId::TelnetOpen, Level::Check, None),
        9200 if ok => add(HintId::SearchOpen, Level::Check, None),
        // Containers of one app reach their database this way: normal.
        p if s.reach != Reach::Docker => {
            if let Some(name) = super::scan::connect_only(p) {
                add(HintId::DbOpen, Level::Check, Some(name.into()));
            }
        }
        _ => {}
    }
    let sensitive: Vec<&str> = s
        .actuator
        .iter()
        // "env-toEnv" and the like are variants of the same page.
        .filter_map(|l| l.split('-').next())
        .filter(|l| SENSITIVE_ACTUATOR.contains(l))
        .fold(vec![], |mut v, l| {
            if !v.contains(&l) {
                v.push(l);
            }
            v
        });
    if !sensitive.is_empty() {
        add(
            HintId::ActuatorOpen,
            Level::Check,
            Some(sensitive.join(", ")),
        );
    }
    if ok
        && s.title.as_deref().is_some_and(|t| {
            t.starts_with("Index of /") || t.starts_with("Directory listing for /")
        })
    {
        add(HintId::DirectoryListing, Level::Check, None);
    }
    let old: Vec<&Report> = reports.iter().filter(|r| r.total > 0).collect();
    if !old.is_empty() {
        let serious = |r: &&Report| r.exploited > 0 || r.worst >= Some(Severity::High);
        let names: Vec<_> = old
            .iter()
            .map(|r| format!("{} {}", r.name, r.version))
            .collect();
        add(
            HintId::OldVersion,
            if old.iter().any(serious) {
                Level::Check
            } else {
                Level::Note
            },
            Some(names.join(", ")),
        );
    }
    if let Some(d) = &s.openapi {
        add(HintId::ApiDocsVisible, Level::Note, Some(d.source.clone()));
    }
    if let Some(v) = s.server.as_deref().filter(|v| shows_version(v)) {
        add(HintId::VersionVisible, Level::Note, Some(v.into()));
    }
    out
}

/// "nginx/1.18.0", but not "nginx" or "AirTunes/845.5.1" (nothing a person can change).
fn shows_version(server: &str) -> bool {
    !server.starts_with("AirTunes")
        && server.split_once('/').is_some_and(|(_, v)| {
            v.starts_with(|c: char| c.is_ascii_digit())
                && v.split([' ', '(']).next().is_some_and(|v| v.contains('.'))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn svc(v: serde_json::Value) -> Service {
        let mut s = serde_json::json!({
            "host": "192.168.0.7", "port": 8080, "scheme": "http",
            "base_url": "http://192.168.0.7:8080", "health": [], "is_self": false,
        });
        for (k, x) in v.as_object().unwrap() {
            s[k] = x.clone();
        }
        serde_json::from_value(s).unwrap()
    }

    fn ids(s: &Service) -> Vec<(HintId, Level)> {
        hints(s, &[]).iter().map(|h| (h.id, h.level)).collect()
    }

    #[test]
    fn an_open_database_depends_on_who_reaches_it() {
        let db = |reach: &str| {
            ids(&svc(
                serde_json::json!({ "port": 3306, "base_url": "", "reach": reach }),
            ))
        };
        assert_eq!(db("network"), [(HintId::DbOpen, Level::Check)]);
        assert_eq!(db("docker_host"), [(HintId::DbOpen, Level::Note)]);
        assert_eq!(db("docker"), []);
        assert_eq!(db("local_only"), []);
    }

    #[test]
    fn an_old_version_is_worth_checking() {
        let s = svc(serde_json::json!({ "status": 200, "server": "Apache/2.4.49 (Unix)" }));
        let list = crate::discovery::flaws::FlawList::built_in();
        let hint = |s: &Service| {
            let all = hints(s, &s.reports(&list));
            all.into_iter().find(|h| h.id == HintId::OldVersion)
        };
        let h = hint(&s).unwrap();
        assert_eq!(h.level, Level::Check);
        assert_eq!(h.detail.as_deref(), Some("Apache 2.4.49"));
        assert!(hint(&svc(serde_json::json!({ "server": "Apache" }))).is_none());
    }

    #[test]
    fn reads_signals_from_what_answered() {
        let s = svc(serde_json::json!({
            "status": 200, "title": "Index of /", "server": "nginx/1.18.0 (Ubuntu)",
            "actuator": ["health", "env", "env-toEnv", "heapdump"],
        }));
        assert_eq!(
            ids(&s),
            [
                (HintId::ActuatorOpen, Level::Check),
                (HintId::DirectoryListing, Level::Check),
                (HintId::VersionVisible, Level::Note),
            ]
        );
        assert_eq!(hints(&s, &[])[0].detail.as_deref(), Some("env, heapdump"));
        let quiet = serde_json::json!({ "status": 200, "server": "nginx", "actuator": ["health"] });
        assert!(hints(&svc(quiet), &[]).is_empty());
        // A login page in front of the search server is what it should have.
        assert!(ids(&svc(serde_json::json!({ "port": 9200, "status": 401 }))).is_empty());
    }
}
