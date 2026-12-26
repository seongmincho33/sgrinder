//! Which server to check: typed by a person, or suggested because a test was aimed at it.

use super::look::Site;
use crate::api::{EnvVar, TestRun};
use crate::envvars::PublicVar;
use reqwest::Url;

/// Path of the practice API, which is a part of sgrinder itself.
const PRACTICE: &str = "/api/practice";
/// Servers suggested for one test.
const MAX_SITES: usize = 3;

/// An address as people type it: the scheme can be missing, and what comes after the path
/// is dropped.
pub fn typed(address: &str) -> Result<Site, &'static str> {
    let a = address.trim();
    let full = if a.contains("://") {
        a.to_string()
    } else {
        let host = a.split('/').next().unwrap_or_default();
        let tls = host.ends_with(":443") || host.ends_with(":8443");
        format!("{}://{a}", if tls { "https" } else { "http" })
    };
    let bad = "Enter a web address such as https://shop.example.com or 192.168.0.7:8080";
    let u = Url::parse(&full).map_err(|_| bad)?;
    if u.path().starts_with(PRACTICE) {
        return Err("The practice server is a part of sgrinder, so there is nothing to check");
    }
    site(&u, true).ok_or(bad)
}

/// From the requests that were really sent, then from the script.
pub fn of_test(t: &TestRun, global: &[PublicVar]) -> Vec<Site> {
    let mut out = vec![];
    for name in t.report.iter().flat_map(|r| r.requests.keys()) {
        // A request without a name of its own is called "GET http://host/path".
        if let Some((method, url)) = name.split_once(' ') {
            add(&mut out, url, method == "GET");
        }
    }
    for s in of_script(&t.script, &t.config.env, global) {
        merge(&mut out, s);
    }
    out.truncate(MAX_SITES);
    out
}

/// From the addresses written in a script and the variables it reads. Secret values are
/// left out, since the addresses are shown.
fn of_script(script: &str, env: &[EnvVar], global: &[PublicVar]) -> Vec<Site> {
    let code: String = script
        .lines()
        .map(|l| l.split("--").next().unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n");
    let mut out = vec![];
    for (i, _) in code.match_indices("http") {
        // Whole string literals only.
        let Some(quote) = code[..i].chars().next_back().filter(|c| "\"'".contains(*c)) else {
            continue;
        };
        let rest = &code[i..];
        let Some(end) = rest.find([quote, '\n']) else {
            continue;
        };
        let after = rest[end + 1..].trim_start();
        // `"http://x/users/" .. id` is only the start of an address.
        let read = code[..i - 1].trim_end().ends_with("http.get(") && !after.starts_with("..");
        add(&mut out, &rest[..end], read);
    }
    for name in env_names(&code) {
        let value = env
            .iter()
            .find(|v| v.name == name)
            .map(|v| v.value.as_str())
            .or_else(|| {
                let g = global.iter().find(|v| v.name == name)?;
                g.value.as_deref()
            });
        if let Some(v) = value {
            add(&mut out, v, false);
        }
    }
    out.truncate(MAX_SITES);
    out
}

fn env_names(code: &str) -> Vec<&str> {
    code.match_indices("env.")
        .filter(|(i, _)| {
            !code[..*i]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
        })
        .map(|(i, _)| {
            let rest = &code[i + 4..];
            let end = rest
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(rest.len());
            &rest[..end]
        })
        .collect()
}

/// `read`: the test sent a GET to exactly this address, so one more does no harm.
fn add(out: &mut Vec<Site>, url: &str, read: bool) {
    let Ok(u) = Url::parse(url) else { return };
    if u.path().starts_with(PRACTICE) {
        return;
    }
    if let Some(s) = site(&u, read) {
        merge(out, s);
    }
}

fn site(u: &Url, with_path: bool) -> Option<Site> {
    let host = u.host_str().filter(|h| !h.is_empty())?;
    let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
    matches!(u.scheme(), "http" | "https").then(|| Site {
        origin: format!("{}://{host}{port}", u.scheme()),
        path: (with_path && u.path() != "/").then(|| u.path().to_string()),
    })
}

fn merge(out: &mut Vec<Site>, s: Site) {
    match out.iter_mut().find(|x| x.origin == s.origin) {
        Some(x) => x.path = x.path.take().or(s.path),
        None => out.push(s),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(script: &str) -> Vec<(String, Option<String>)> {
        let env = [EnvVar {
            name: "BASE".into(),
            value: "https://shop.test/api".into(),
        }];
        let global = [PublicVar {
            name: "HIDDEN".into(),
            secret: true,
            value: None,
            hint: None,
        }];
        of_script(script, &env, &global)
            .into_iter()
            .map(|s| (s.origin, s.path))
            .collect()
    }

    #[test]
    fn typed_addresses() {
        let t = |a: &str| typed(a).map(|s| (s.origin, s.path));
        assert_eq!(
            t(" 192.168.0.7:8080 "),
            Ok(("http://192.168.0.7:8080".into(), None))
        );
        assert_eq!(
            t("shop.test:8443/a?key=1#x"),
            Ok(("https://shop.test:8443".into(), Some("/a".into())))
        );
        assert_eq!(
            t("https://me:pw@Shop.test/"),
            Ok(("https://shop.test".into(), None))
        );
        for a in [
            "",
            "http://",
            "ftp://a.test",
            "a b",
            "http://x/api/practice/products",
        ] {
            assert!(t(a).is_err(), "{a}");
        }
    }

    #[test]
    fn reads_addresses_from_a_script() {
        let s = r#"
            -- http.get("http://comment.test/")
            http.get("http://10.0.0.7:8080/items?page=1")
            http.post('http://10.0.0.7:8080/orders', body)
            http.get(env.BASE .. "/a") http.get(env.HIDDEN)
            http.get(env.SGRINDER_PRACTICE_URL .. "/products")
        "#;
        assert_eq!(
            seen(s),
            [
                ("http://10.0.0.7:8080".into(), Some("/items".into())),
                ("https://shop.test".into(), None)
            ]
        );
    }

    #[test]
    fn a_path_that_goes_on_is_not_requested() {
        assert_eq!(
            seen(r#"http.get("http://a.test/users/" .. id)"#),
            [("http://a.test".into(), None)]
        );
        assert!(seen("local x = 1").is_empty());
    }
}
