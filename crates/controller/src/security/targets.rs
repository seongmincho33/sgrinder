//! Which servers a test was aimed at.

use super::{look::Site, MAX_SITES};
use crate::api::{EnvVar, TestRun};
use crate::envvars::PublicVar;
use reqwest::Url;

/// Path of the practice API, which is a part of sgrinder itself.
const PRACTICE: &str = "/api/practice";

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
pub fn of_script(script: &str, env: &[EnvVar], global: &[PublicVar]) -> Vec<Site> {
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
    let Some(host) = u.host_str().filter(|h| !h.is_empty()) else {
        return;
    };
    if !matches!(u.scheme(), "http" | "https") || u.path().starts_with(PRACTICE) {
        return;
    }
    let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
    let site = Site {
        origin: format!("{}://{host}{port}", u.scheme()),
        path: (read && u.path() != "/").then(|| u.path().to_string()),
    };
    merge(out, site);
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
