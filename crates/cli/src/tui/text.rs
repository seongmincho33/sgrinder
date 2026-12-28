//! Texts of the terminal UI. Korean and English are built into the program.

use serde_json::{Map, Value};
use std::sync::LazyLock;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
pub enum Lang {
    En,
    Ko,
}

static EN: LazyLock<Map<String, Value>> = LazyLock::new(|| read(include_str!("locales/en.json")));
static KO: LazyLock<Map<String, Value>> = LazyLock::new(|| read(include_str!("locales/ko.json")));

fn read(json: &str) -> Map<String, Value> {
    serde_json::from_str(json).expect("built-in texts are valid JSON")
}

impl Lang {
    /// The language of the terminal: the first of these variables that is set decides.
    pub fn from_env() -> Self {
        let set = ["LC_ALL", "LC_MESSAGES", "LANG"]
            .iter()
            .filter_map(|k| std::env::var(k).ok())
            .find(|v| !v.is_empty());
        match set {
            Some(v) if v.starts_with("ko") => Lang::Ko,
            _ => Lang::En,
        }
    }

    pub fn other(self) -> Self {
        match self {
            Lang::En => Lang::Ko,
            Lang::Ko => Lang::En,
        }
    }

    pub fn get(self, key: &str) -> &'static str {
        let texts: &'static Map<String, Value> = match self {
            Lang::En => &EN,
            Lang::Ko => &KO,
        };
        let text = texts.get(key).and_then(Value::as_str);
        debug_assert!(text.is_some(), "no text for {key}");
        text.unwrap_or("?")
    }

    /// Fills the `{name}` placeholders of a text.
    pub fn fill(self, key: &str, values: &[(&str, &str)]) -> String {
        let mut rest = self.get(key);
        let mut out = String::new();
        // One pass, so a value that contains braces is left alone.
        while let Some(open) = rest.find('{') {
            let Some(len) = rest[open..].find('}') else {
                break;
            };
            let name = &rest[open + 1..open + len];
            out.push_str(&rest[..open]);
            match values.iter().find(|(k, _)| *k == name) {
                Some((_, v)) => out.push_str(v),
                None => out.push_str(&rest[open..=open + len]),
            }
            rest = &rest[open + len + 1..];
        }
        out + rest
    }

    pub fn time(self, d: Duration) -> String {
        let s = d.as_secs_f64().round() as u64;
        let (h, m, s) = (s / 3600, s / 60 % 60, s % 60);
        let units = match self {
            Lang::En => ["h", "m", "s"],
            Lang::Ko => ["시간", "분", "초"],
        };
        let parts: Vec<String> = [h, m, s]
            .iter()
            .zip(units)
            .filter(|(n, _)| **n > 0)
            .map(|(n, u)| format!("{n}{u}"))
            .collect();
        if parts.is_empty() {
            format!("0{}", units[2])
        } else {
            parts.join(" ")
        }
    }
}

/// Text from a server or a script, safe to draw: escape sequences and line breaks in it
/// must not reach the terminal.
pub fn clean(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

/// Like [`clean`] for a text of several lines: line breaks stay, tabs become spaces.
pub fn clean_lines(s: &str) -> String {
    s.chars()
        .filter(|c| *c != '\r')
        .map(|c| if c.is_control() && c != '\n' { ' ' } else { c })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn placeholders(s: &str) -> Vec<&str> {
        let mut v: Vec<&str> = s
            .split('{')
            .skip(1)
            .filter_map(|p| p.split('}').next())
            .collect();
        v.sort_unstable();
        v
    }

    #[test]
    fn both_languages_have_the_same_texts() {
        let keys = |m: &Map<String, Value>| m.keys().cloned().collect::<Vec<_>>();
        assert_eq!(keys(&EN), keys(&KO));
        for k in EN.keys() {
            let (en, ko) = (Lang::En.get(k), Lang::Ko.get(k));
            assert_eq!(placeholders(en), placeholders(ko), "{k}");
        }
    }

    #[test]
    fn fills_only_known_placeholders_once() {
        let s = Lang::En.fill("live.elapsed", &[("elapsed", "{total}"), ("total", "9s")]);
        assert_eq!(s, "{total} of 9s");
    }

    #[test]
    fn times_read_naturally() {
        assert_eq!(Lang::En.time(Duration::from_secs(3605)), "1h 5s");
        assert_eq!(Lang::Ko.time(Duration::from_secs(90)), "1분 30초");
        assert_eq!(Lang::Ko.time(Duration::ZERO), "0초");
    }

    #[test]
    fn escape_sequences_are_removed() {
        assert_eq!(clean("a\x1b[31mb\nc"), "a [31mb c");
    }
}
