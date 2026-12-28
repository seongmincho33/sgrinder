//! What to run: the scripts to choose from, and the settings of the next test.

use super::text::Lang;
use crate::goals::Goals;
use anyhow::{Context, Result};
use sgrinder_engine::script::read_options;
use sgrinder_engine::{parse_duration, Options};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

const PRACTICE: &str = include_str!("practice.lua");
/// The variable that holds the address in the practice script.
pub const PRACTICE_URL: &str = "BASE_URL";

/// How deep below the current folder scripts are looked for, and how many are listed.
const DEPTH: usize = 3;
const MAX_SCRIPTS: usize = 200;

#[derive(Clone, Debug, PartialEq)]
pub enum Script {
    Practice,
    File(PathBuf),
}

impl Script {
    pub fn source(&self) -> Result<String> {
        match self {
            Script::Practice => Ok(PRACTICE.to_string()),
            Script::File(p) => {
                std::fs::read_to_string(p).with_context(|| format!("cannot read {}", p.display()))
            }
        }
    }

    pub fn name(&self) -> String {
        match self {
            Script::Practice => "practice".into(),
            Script::File(p) => p.display().to_string(),
        }
    }
}

/// The practice test, then every .lua file in `dir` and the folders below it.
pub fn find_scripts(dir: &Path) -> Vec<Script> {
    let mut found = Vec::new();
    walk(dir, Path::new(""), DEPTH, &mut found);
    found.sort();
    let files = found.into_iter().map(Script::File);
    std::iter::once(Script::Practice).chain(files).collect()
}

fn walk(root: &Path, below: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root.join(below)) else {
        return;
    };
    for e in entries.flatten() {
        if found.len() >= MAX_SCRIPTS {
            return;
        }
        let name = e.file_name();
        let hidden = name.to_string_lossy().starts_with('.');
        // Not through links, which could lead around in circles.
        let Ok(kind) = e.file_type() else { continue };
        let path = below.join(&name);
        if kind.is_dir() {
            if depth > 1 && !hidden && name != "node_modules" && name != "target" {
                walk(root, &path, depth - 1, found);
            }
        } else if path.extension().is_some_and(|x| x == "lua") && !hidden {
            found.push(path);
        }
    }
}

/// Names the script reads as `env.NAME`, in the order they appear.
fn env_names(source: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for line in source.lines() {
        let code = line.split("--").next().unwrap_or("");
        for (at, _) in code.match_indices("env.") {
            let before = code[..at].chars().next_back();
            if before.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '.') {
                continue;
            }
            let name: String = code[at + 4..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                .collect();
            if !name.is_empty() && !names.contains(&name) {
                names.push(name);
            }
        }
    }
    names
}

#[derive(Clone, Debug, PartialEq)]
pub enum Field {
    Vusers,
    Duration,
    RampUp,
    Rate,
    Iterations,
    Env(String),
    MaxP95,
    MaxErrors,
}

impl Field {
    /// Key of its label; `None` for a variable, which is shown by its own name.
    fn key(&self) -> Option<&'static str> {
        Some(match self {
            Field::Vusers => "settings.vusers",
            Field::Duration => "settings.duration",
            Field::RampUp => "settings.ramp_up",
            Field::Rate => "settings.rate",
            Field::Iterations => "settings.iterations",
            Field::MaxP95 => "settings.max_p95",
            Field::MaxErrors => "settings.max_errors",
            Field::Env(_) => return None,
        })
    }

    pub fn label(&self, lang: Lang) -> String {
        match self {
            Field::Env(name) => name.clone(),
            f => lang.get(f.key().unwrap_or_default()).to_string(),
        }
    }

    pub fn about(&self, lang: Lang) -> String {
        match (self, self.key()) {
            (Field::Env(name), _) => lang.fill("settings.env.about", &[("name", name)]),
            (_, Some(k)) => lang.get(&format!("{k}.about")).to_string(),
            _ => String::new(),
        }
    }
}

/// The settings of one script, as text the person can edit.
#[derive(Clone, Debug)]
pub struct Settings {
    pub script: Script,
    pub rows: Vec<(Field, String)>,
}

/// Everything a run needs.
pub struct Plan {
    pub script: Script,
    pub source: String,
    pub options: Options,
    pub env: BTreeMap<String, String>,
    pub goals: Goals,
}

fn time_text(d: Duration) -> String {
    if d.is_zero() {
        String::new()
    } else {
        humantime::format_duration(d).to_string()
    }
}

impl Settings {
    /// Starts from the values in the script and the `-e` values of the command line.
    pub fn load(script: &Script, env: &BTreeMap<String, String>) -> Result<Self> {
        let source = script.source()?;
        let o = read_options(&source, &format!("@{}", script.name()))?;
        let mut rows = Vec::new();
        if *script != Script::Practice {
            rows.extend(env_names(&source).into_iter().map(|n| {
                let value = env.get(&n).cloned().unwrap_or_default();
                (Field::Env(n), value)
            }));
        }
        rows.extend([
            (Field::Vusers, o.vusers.to_string()),
            (Field::Duration, time_text(o.duration)),
            (Field::RampUp, time_text(o.ramp_up)),
            (
                Field::Rate,
                o.rate.map(|r| r.to_string()).unwrap_or_default(),
            ),
            (
                Field::Iterations,
                o.iterations.map(|n| n.to_string()).unwrap_or_default(),
            ),
            (Field::MaxP95, String::new()),
            (Field::MaxErrors, "1".into()),
        ]);
        Ok(Self {
            script: script.clone(),
            rows,
        })
    }

    /// Checks one value; the error is a sentence for the person.
    pub fn check(field: &Field, value: &str, lang: Lang) -> Result<(), String> {
        let v = value.trim();
        let label = field.label(lang);
        let invalid = |key| Err(lang.fill(key, &[("field", &label)]));
        let positive = |v: &str| v.parse::<f64>().is_ok_and(|n| n.is_finite() && n > 0.0);
        match field {
            Field::Vusers if !v.parse::<u64>().is_ok_and(|n| n > 0) => invalid("invalid.vusers"),
            Field::Duration | Field::RampUp if !v.is_empty() && parse_duration(v).is_err() => {
                invalid("invalid.duration")
            }
            Field::MaxP95 if !v.is_empty() && !parse_duration(v).is_ok_and(|d| !d.is_zero()) => {
                invalid("invalid.duration")
            }
            Field::Rate if !v.is_empty() && !positive(v) => invalid("invalid.number"),
            Field::Iterations if !v.is_empty() && !v.parse::<u64>().is_ok_and(|n| n > 0) => {
                invalid("invalid.number")
            }
            Field::MaxErrors if !v.parse::<f64>().is_ok_and(|n| (0.0..=100.0).contains(&n)) => {
                invalid("invalid.percent")
            }
            _ => Ok(()),
        }
    }

    /// Reads the script again, so changes made in an editor meanwhile count.
    pub fn plan(&self, env: &BTreeMap<String, String>, lang: Lang) -> Result<Plan, String> {
        let source = self.script.source().map_err(|e| format!("{e:#}"))?;
        let mut o = read_options(&source, &format!("@{}", self.script.name()))
            .map_err(|e| format!("{e:#}"))?;
        let mut goals = Goals {
            max_error_rate_pct: 1.0,
            max_p95_ms: None,
            max_p99_ms: None,
            min_rps: None,
        };
        let mut env = env.clone();
        for (field, value) in &self.rows {
            Self::check(field, value, lang)?;
            let v = value.trim();
            // Checked above: what does not parse now is empty.
            let time = || parse_duration(v).unwrap_or_default();
            match field {
                Field::Vusers => o.vusers = v.parse().unwrap_or(1),
                Field::Duration => o.duration = time(),
                Field::RampUp => o.ramp_up = time(),
                Field::Rate => o.rate = v.parse().ok(),
                Field::Iterations => o.iterations = v.parse().ok(),
                Field::MaxP95 if v.is_empty() => {}
                Field::MaxP95 => goals.max_p95_ms = Some(time().as_secs_f64() * 1000.0),
                Field::MaxErrors => goals.max_error_rate_pct = v.parse().unwrap_or(1.0),
                Field::Env(name) if v.is_empty() => {
                    env.remove(name);
                }
                Field::Env(name) => {
                    env.insert(name.clone(), v.to_string());
                }
            }
        }
        let problem = if o.rate.is_some() && (o.duration.is_zero() || o.iterations.is_some()) {
            Some("invalid.rate")
        } else if o.duration.is_zero() && o.iterations.is_none() {
            Some("invalid.endless")
        } else if o.ramp_up > o.duration && o.iterations.is_none() {
            Some("invalid.ramp_up")
        } else {
            None
        };
        if let Some(key) = problem {
            return Err(lang.get(key).to_string());
        }
        o.validate().map_err(|e| format!("{e:#}"))?;
        Ok(Plan {
            script: self.script.clone(),
            source,
            options: o,
            env,
            goals,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn practice() -> Settings {
        Settings::load(&Script::Practice, &BTreeMap::new()).unwrap()
    }

    fn set(s: &mut Settings, f: Field, v: &str) {
        s.rows.iter_mut().find(|r| r.0 == f).unwrap().1 = v.into();
    }

    #[test]
    fn settings_start_from_the_script_and_reach_the_engine() {
        let mut s = practice();
        let p = s.plan(&BTreeMap::new(), Lang::En).unwrap();
        assert_eq!(p.options.vusers, 20);
        assert_eq!(p.options.duration, Duration::from_secs(20));
        assert_eq!(p.goals.max_p95_ms, None);

        set(&mut s, Field::Vusers, "7");
        set(&mut s, Field::Duration, "1m");
        set(&mut s, Field::RampUp, "");
        set(&mut s, Field::Rate, "2.5");
        set(&mut s, Field::MaxP95, "300ms");
        set(&mut s, Field::MaxErrors, "0.5");
        let p = s.plan(&BTreeMap::new(), Lang::En).unwrap();
        assert_eq!(p.options.vusers, 7);
        assert_eq!(p.options.duration, Duration::from_secs(60));
        assert_eq!(p.options.ramp_up, Duration::ZERO);
        assert_eq!(p.options.rate, Some(2.5));
        assert_eq!(p.goals.max_p95_ms, Some(300.0));
        assert_eq!(p.goals.max_error_rate_pct, 0.5);
    }

    #[test]
    fn values_that_cannot_run_are_refused() {
        for (field, value) in [
            (Field::Vusers, "0"),
            (Field::Vusers, ""),
            (Field::Duration, "soon"),
            (Field::Duration, ""),
            (Field::RampUp, "1h"),
            (Field::Rate, "-1"),
            (Field::Rate, "NaN"),
            (Field::Iterations, "1.5"),
            (Field::MaxP95, "0"),
            (Field::MaxErrors, "101"),
        ] {
            let mut s = practice();
            set(&mut s, field.clone(), value);
            assert!(
                s.plan(&BTreeMap::new(), Lang::Ko).is_err(),
                "{field:?} {value}"
            );
        }
    }

    #[test]
    fn finds_script_variables() {
        let src =
            "-- env.OLD\nlocal a = env.BASE_URL .. env.TOKEN\nmy_env.X() x.env.Y() env.TOKEN()";
        assert_eq!(env_names(src), ["BASE_URL", "TOKEN"]);
    }

    #[test]
    fn lists_scripts_below_the_folder() {
        let dir = std::env::temp_dir().join(format!("sgrinder-tui-{}", std::process::id()));
        for d in ["a", "node_modules", ".git"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
            std::fs::write(dir.join(d).join("x.lua"), "").unwrap();
        }
        std::fs::write(dir.join("b.lua"), "").unwrap();
        std::fs::write(dir.join("b.txt"), "").unwrap();
        let found = find_scripts(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        let names: Vec<String> = found.iter().map(Script::name).collect();
        let a = Path::new("a").join("x.lua").display().to_string();
        assert_eq!(names, ["practice".to_string(), a, "b.lua".into()]);
    }
}
