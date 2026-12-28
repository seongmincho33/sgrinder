//! Assistant settings: the Claude API key (encrypted at rest) and the chosen model.
//!
//! The key is sealed with ChaCha20-Poly1305. The 32-byte master key comes from
//! `SGRINDER_SECRET_KEY` (base64 or 64 hex characters) when set, otherwise from
//! `<data>/secret.key`, created on first use with owner-only permissions. Without a
//! data directory nothing is written and the key lives only in memory.
//!
//! The plaintext key never leaves the controller: the API only reports whether a key
//! is set and its last four characters.

use anyhow::{bail, Context, Result};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const DEFAULT_MODEL: &str = "claude-sonnet-5-5";
/// Models offered in the settings page. Any other Claude model ID can be typed in.
pub const MODELS: &[(&str, &str)] = &[
    (
        "claude-sonnet-5-6",
        "Claude Sonnet 5.6 (latest, fast and affordable)",
    ),
    ("claude-sonnet-5-5", "Claude Sonnet 5.5 (default)"),
    (
        "claude-opus-5-6",
        "Claude Opus 5.6 (latest, deeper analysis)",
    ),
    ("claude-opus-5-5", "Claude Opus 5.5"),
    (
        "claude-haiku-5-5",
        "Claude Haiku 5.5 (fastest and cheapest)",
    ),
    (
        "claude-fable-5-2",
        "Claude Fable 5.2 (hardest analysis, most expensive)",
    ),
];
const AAD: &[u8] = b"sgrinder-assistant-api-key-v1";

#[derive(Serialize, Deserialize, Default)]
struct OnDisk {
    model: Option<String>,
    api_key: Option<Sealed>,
    key_hint: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct Sealed {
    nonce: String,
    ciphertext: String,
}

pub struct Store {
    file: Option<PathBuf>,
    cipher: ChaCha20Poly1305,
    st: Mutex<State>,
    problem: Option<String>,
}

#[derive(Default, Clone)]
struct State {
    model: Option<String>,
    api_key: Option<String>,
    key_hint: Option<String>,
}

/// What the browser may see.
#[derive(Serialize, Clone, Debug)]
pub struct PublicSettings {
    pub configured: bool,
    /// e.g. "…a1B2"
    pub key_hint: Option<String>,
    pub model: String,
    pub models: Vec<ModelChoice>,
    /// Whether the key survives a controller restart.
    pub persisted: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct ModelChoice {
    pub id: String,
    pub label: String,
}

pub fn is_known_model(m: &str) -> bool {
    MODELS.iter().any(|(id, _)| *id == m)
}

/// Whether `m` looks like a Claude model ID. It ends up in a URL path, so only plain
/// ID characters are allowed; whether the model exists is for the API to say.
pub fn is_valid_model_id(m: &str) -> bool {
    m.len() <= 100
        && m.strip_prefix("claude-").is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
        })
}

fn hint(key: &str) -> String {
    let tail: String = key
        .chars()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("…{tail}")
}

pub(crate) fn master_key(dir: Option<&Path>) -> Result<[u8; 32]> {
    if let Some(v) = std::env::var("SGRINDER_SECRET_KEY")
        .ok()
        .filter(|v| !v.trim().is_empty())
    {
        let v = v.trim();
        let bytes = if v.len() == 64 && v.chars().all(|c| c.is_ascii_hexdigit()) {
            (0..32)
                .map(|i| u8::from_str_radix(&v[i * 2..i * 2 + 2], 16))
                .collect::<Result<Vec<u8>, _>>()?
        } else {
            B64.decode(v)
                .context("SGRINDER_SECRET_KEY must be base64 or hex")?
        };
        let Ok(k) = <[u8; 32]>::try_from(bytes.as_slice()) else {
            bail!("SGRINDER_SECRET_KEY must be 32 bytes (openssl rand -base64 32)");
        };
        return Ok(k);
    }
    let Some(dir) = dir else {
        let k = ChaCha20Poly1305::generate_key(&mut OsRng);
        return Ok(k.into());
    };
    let path = dir.join("secret.key");
    if let Ok(b) = std::fs::read(&path) {
        let Ok(k) = <[u8; 32]>::try_from(b.as_slice()) else {
            bail!("{} is not 32 bytes", path.display());
        };
        return Ok(k);
    }
    let k: [u8; 32] = ChaCha20Poly1305::generate_key(&mut OsRng).into();
    write_private(&path, &k)?;
    Ok(k)
}

/// Writes a file readable only by the owner (on Unix).
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension("tmp");
    {
        use std::io::Write;
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.mode(0o600);
        }
        let mut f = o
            .open(&tmp)
            .with_context(|| format!("cannot write {}", tmp.display()))?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

impl Store {
    pub fn open(dir: Option<&Path>) -> Result<Self> {
        let cipher = ChaCha20Poly1305::new(Key::from_slice(&master_key(dir)?));
        let file = dir.map(|d| d.join("assistant.json"));
        let mut state = State::default();
        let mut problem = None;
        if let Some(f) = &file {
            if let Ok(bytes) = std::fs::read(f) {
                let d: OnDisk = serde_json::from_slice(&bytes)
                    .with_context(|| format!("cannot read {}", f.display()))?;
                state.model = d.model.filter(|m| is_valid_model_id(m));
                if let Some(s) = d.api_key {
                    match open_sealed(&cipher, &s) {
                        Ok(k) => {
                            state.key_hint = Some(hint(&k));
                            state.api_key = Some(k);
                        }
                        Err(e) => {
                            problem = Some(format!(
                                "Couldn't decrypt the AI assistant's API key (did the encryption key change?): {e:#}"
                            ))
                        }
                    }
                }
            }
        }
        Ok(Self {
            file,
            cipher,
            st: Mutex::new(state),
            problem,
        })
    }

    /// Why a stored key could not be used, if there is one.
    pub fn problem(&self) -> Option<&str> {
        self.problem.as_deref()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.st.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn public(&self) -> PublicSettings {
        let st = self.lock();
        PublicSettings {
            configured: st.api_key.is_some(),
            key_hint: st.key_hint.clone(),
            model: st.model.clone().unwrap_or_else(|| DEFAULT_MODEL.into()),
            models: MODELS
                .iter()
                .map(|(id, label)| ModelChoice {
                    id: (*id).into(),
                    label: (*label).into(),
                })
                .collect(),
            persisted: self.file.is_some(),
        }
    }

    /// The key and model for one chat request.
    pub fn credentials(&self) -> Option<(String, String)> {
        let st = self.lock();
        Some((
            st.api_key.clone()?,
            st.model.clone().unwrap_or_else(|| DEFAULT_MODEL.into()),
        ))
    }

    pub fn model(&self) -> String {
        self.lock()
            .model
            .clone()
            .unwrap_or_else(|| DEFAULT_MODEL.into())
    }

    /// `api_key: Some("")` deletes the key; `None` leaves it as it is.
    pub fn update(&self, api_key: Option<&str>, model: Option<&str>) -> Result<()> {
        let mut st = self.lock();
        let mut next = st.clone();
        if let Some(m) = model {
            if !is_valid_model_id(m) {
                bail!("Not a valid Claude model ID: {m}");
            }
            next.model = Some(m.to_string());
        }
        if let Some(k) = api_key {
            let k = k.trim();
            if k.is_empty() {
                next.api_key = None;
                next.key_hint = None;
            } else {
                next.key_hint = Some(hint(k));
                next.api_key = Some(k.to_string());
            }
        }
        self.save(&next)?;
        *st = next;
        Ok(())
    }

    fn save(&self, st: &State) -> Result<()> {
        let Some(f) = &self.file else { return Ok(()) };
        let api_key = match &st.api_key {
            Some(k) => Some(seal(&self.cipher, k)?),
            None => None,
        };
        let d = OnDisk {
            model: st.model.clone(),
            api_key,
            key_hint: st.key_hint.clone(),
        };
        write_private(f, &serde_json::to_vec_pretty(&d)?)
    }
}

pub(crate) fn seal(c: &ChaCha20Poly1305, plain: &str) -> Result<Sealed> {
    let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ct = c
        .encrypt(
            &nonce,
            Payload {
                msg: plain.as_bytes(),
                aad: AAD,
            },
        )
        .map_err(|_| anyhow::anyhow!("encryption failed"))?;
    Ok(Sealed {
        nonce: B64.encode(nonce),
        ciphertext: B64.encode(ct),
    })
}

pub(crate) fn open_sealed(c: &ChaCha20Poly1305, s: &Sealed) -> Result<String> {
    let nonce = B64.decode(&s.nonce)?;
    if nonce.len() != 12 {
        bail!("bad nonce");
    }
    let ct = B64.decode(&s.ciphertext)?;
    let plain = c
        .decrypt(Nonce::from_slice(&nonce), Payload { msg: &ct, aad: AAD })
        .map_err(|_| anyhow::anyhow!("decryption failed"))?;
    Ok(String::from_utf8(plain)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_is_encrypted_on_disk_and_survives_restart() {
        let dir = std::env::temp_dir().join(format!("sg-assist-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let s = Store::open(Some(&dir)).unwrap();
        assert!(!s.public().configured);
        s.update(Some("sk-ant-test-SECRET-1234"), Some("claude-opus-5-5"))
            .unwrap();
        let raw = std::fs::read_to_string(dir.join("assistant.json")).unwrap();
        assert!(
            !raw.contains("SECRET"),
            "key must not be stored in plain text"
        );
        let p = s.public();
        assert_eq!(p.key_hint.as_deref(), Some("…1234"));
        assert_eq!(p.model, "claude-opus-5-5");

        let s2 = Store::open(Some(&dir)).unwrap();
        assert_eq!(
            s2.credentials().unwrap(),
            ("sk-ant-test-SECRET-1234".into(), "claude-opus-5-5".into())
        );
        // A model that is not in the list survives a restart too.
        s2.update(None, Some("claude-opus-9")).unwrap();
        assert_eq!(Store::open(Some(&dir)).unwrap().model(), "claude-opus-9");
        s2.update(Some(""), None).unwrap();
        assert!(!Store::open(Some(&dir)).unwrap().public().configured);
        assert!(s2.update(None, Some("gpt-4")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn model_ids_are_plain() {
        assert!(MODELS.iter().all(|(id, _)| is_valid_model_id(id)));
        assert!(is_known_model(DEFAULT_MODEL));
        assert!(is_valid_model_id("claude-haiku-4-5-20251001"));
        for bad in [
            "",
            "claude-",
            "gpt-4",
            "claude-x/../y",
            "claude-x?a=1",
            "claude-모델",
            "claude-a b",
        ] {
            assert!(!is_valid_model_id(bad), "{bad}");
        }
    }
}
