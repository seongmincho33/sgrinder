//! Global environment variables and secrets, readable in scripts as `env.NAME`.
//!
//! Plain values are shown in the UI. Secret values (tokens, passwords) are sealed with
//! the same ChaCha20-Poly1305 master key as the assistant's API key, never sent back to
//! the browser (only their last two characters), and masked in error samples and script
//! errors. Agents receive them in plaintext over their WebSocket when a test starts,
//! because the script needs the real value.

use crate::assistant::store::{master_key, open_sealed, seal, write_private, Sealed};
use anyhow::{bail, Context, Result};
use chacha20poly1305::aead::KeyInit;
use chacha20poly1305::{ChaCha20Poly1305, Key};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Clone)]
struct Var {
    name: String,
    value: String,
    secret: bool,
}

#[derive(Serialize, Deserialize, Default)]
struct OnDisk {
    vars: Vec<DiskVar>,
}

#[derive(Serialize, Deserialize)]
struct DiskVar {
    name: String,
    #[serde(default)]
    value: Option<String>,
    #[serde(default)]
    sealed: Option<Sealed>,
}

/// What the browser sees.
#[derive(Serialize, Clone, Debug)]
pub struct PublicVar {
    pub name: String,
    pub secret: bool,
    /// `None` for secrets.
    pub value: Option<String>,
    /// e.g. "…9x" for a secret.
    pub hint: Option<String>,
}

/// One entry of `PUT /api/env`. For a secret, `value: None` keeps the stored value.
#[derive(Deserialize, Clone, Debug)]
pub struct VarInput {
    pub name: String,
    #[serde(default)]
    pub secret: bool,
    #[serde(default)]
    pub value: Option<String>,
}

pub struct EnvStore {
    file: Option<PathBuf>,
    cipher: ChaCha20Poly1305,
    vars: Mutex<Vec<Var>>,
}

pub fn valid_name(n: &str) -> bool {
    let mut c = n.chars();
    matches!(c.next(), Some(f) if f.is_ascii_alphabetic() || f == '_')
        && c.all(|x| x.is_ascii_alphanumeric() || x == '_')
        && n.len() <= 64
}

fn hint(v: &str) -> String {
    let tail: String = v
        .chars()
        .rev()
        .take(2)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("…{tail}")
}

impl EnvStore {
    pub fn open(dir: Option<&Path>) -> Result<Self> {
        let cipher = ChaCha20Poly1305::new(Key::from_slice(&master_key(dir)?));
        let file = dir.map(|d| d.join("env.json"));
        let mut vars = Vec::new();
        if let Some(f) = &file {
            if let Ok(bytes) = std::fs::read(f) {
                let d: OnDisk = serde_json::from_slice(&bytes)
                    .with_context(|| format!("cannot read {}", f.display()))?;
                for v in d.vars {
                    match (v.value, v.sealed) {
                        (_, Some(s)) => match open_sealed(&cipher, &s) {
                            Ok(value) => vars.push(Var { name: v.name, value, secret: true }),
                            Err(e) => eprintln!(
                                "Couldn't decrypt the secret {} (did the encryption key change?): {e:#}",
                                v.name
                            ),
                        },
                        (Some(value), None) => vars.push(Var { name: v.name, value, secret: false }),
                        _ => {}
                    }
                }
            }
        }
        Ok(Self {
            file,
            cipher,
            vars: Mutex::new(vars),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<Var>> {
        self.vars.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn public(&self) -> Vec<PublicVar> {
        self.lock()
            .iter()
            .map(|v| PublicVar {
                name: v.name.clone(),
                secret: v.secret,
                value: (!v.secret).then(|| v.value.clone()),
                hint: v.secret.then(|| hint(&v.value)),
            })
            .collect()
    }

    /// Replaces the whole list.
    pub fn replace(&self, input: Vec<VarInput>) -> Result<()> {
        let mut cur = self.lock();
        let mut next: Vec<Var> = Vec::new();
        for i in input {
            let name = i.name.trim().to_string();
            if !valid_name(&name) {
                bail!(
                    "Variable names can use only letters, digits and underscores, and can't start with a digit: {name}"
                );
            }
            if next.iter().any(|v| v.name == name) {
                bail!("The same name appears twice: {name}");
            }
            let value = match i.value {
                Some(v) => v,
                None if i.secret => match cur.iter().find(|v| v.name == name && v.secret) {
                    Some(old) => old.value.clone(),
                    None => bail!("Enter a value for the secret {name}"),
                },
                None => String::new(),
            };
            next.push(Var {
                name,
                value,
                secret: i.secret,
            });
        }
        self.save(&next)?;
        *cur = next;
        Ok(())
    }

    fn save(&self, vars: &[Var]) -> Result<()> {
        let Some(f) = &self.file else { return Ok(()) };
        let mut d = OnDisk::default();
        for v in vars {
            d.vars.push(if v.secret {
                DiskVar {
                    name: v.name.clone(),
                    value: None,
                    sealed: Some(seal(&self.cipher, &v.value)?),
                }
            } else {
                DiskVar {
                    name: v.name.clone(),
                    value: Some(v.value.clone()),
                    sealed: None,
                }
            });
        }
        write_private(f, &serde_json::to_vec_pretty(&d)?)
    }

    /// Values for one run: globals, then the test's own variables on top.
    /// Returns (env, secret values).
    pub fn resolve(
        &self,
        test_vars: &[crate::api::EnvVar],
    ) -> (BTreeMap<String, String>, Vec<String>) {
        let vars = self.lock();
        let mut env: BTreeMap<String, String> = vars
            .iter()
            .map(|v| (v.name.clone(), v.value.clone()))
            .collect();
        let secrets: Vec<String> = vars
            .iter()
            .filter(|v| v.secret)
            .map(|v| v.value.clone())
            .collect();
        for v in test_vars {
            env.insert(v.name.clone(), v.value.clone());
        }
        (env, secrets)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_survive_reopen_and_are_hidden() {
        let dir = std::env::temp_dir().join(format!("sg-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let s = EnvStore::open(Some(&dir)).unwrap();
        s.replace(vec![
            VarInput {
                name: "BASE_URL".into(),
                secret: false,
                value: Some("http://a".into()),
            },
            VarInput {
                name: "TOKEN".into(),
                secret: true,
                value: Some("abcd1234".into()),
            },
        ])
        .unwrap();
        let raw = std::fs::read_to_string(dir.join("env.json")).unwrap();
        assert!(!raw.contains("abcd1234"));
        let s = EnvStore::open(Some(&dir)).unwrap();
        let p = s.public();
        assert_eq!(p[1].value, None);
        assert_eq!(p[1].hint.as_deref(), Some("…34"));
        // Keeping a secret without resending it.
        s.replace(vec![VarInput {
            name: "TOKEN".into(),
            secret: true,
            value: None,
        }])
        .unwrap();
        let (env, secrets) = s.resolve(&[]);
        assert_eq!(env["TOKEN"], "abcd1234");
        assert_eq!(secrets, vec!["abcd1234".to_string()]);
        assert!(s
            .replace(vec![VarInput {
                name: "1X".into(),
                secret: false,
                value: None
            }])
            .is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
