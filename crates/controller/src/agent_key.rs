//! The key that lets an agent join without a person approving it.
//!
//! An agent receives scripts and secret values, so the controller must know that it is
//! really ours. The controller creates the key (`<data>/agent.key`) and an agent shows it
//! when it connects. An agent without the key can still connect, but it gets no work
//! until someone approves it on the Agents page.

use anyhow::{Context, Result};
use chacha20poly1305::aead::{rand_core::RngCore, OsRng};
use std::path::Path;

/// 32 random bytes as hex.
pub fn random() -> String {
    let mut b = [0u8; 32];
    OsRng.fill_bytes(&mut b);
    b.iter().map(|b| format!("{b:02x}")).collect()
}

/// The key in a file. `None` if there is no file yet or it is empty.
pub fn read(path: &Path) -> Option<String> {
    let key = std::fs::read_to_string(path).ok()?.trim().to_string();
    (!key.is_empty()).then_some(key)
}

/// The key in a file, which is created with a new key if needed.
pub fn read_or_create(path: &Path) -> Result<String> {
    if let Some(key) = read(path) {
        return Ok(key);
    }
    let key = random();
    crate::assistant::store::write_private(path, key.as_bytes())
        .with_context(|| format!("cannot save the agent key in {}", path.display()))?;
    Ok(key)
}

/// Compares without revealing through its running time how much of the key is right.
pub fn matches(expected: &str, given: &str) -> bool {
    expected.len() == given.len()
        && expected
            .bytes()
            .zip(given.bytes())
            .fold(0, |acc, (a, b)| acc | (a ^ b))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_created_once_and_compared_whole() {
        let dir = std::env::temp_dir().join(format!("sgrinder-key-{}", random()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("agent.key");
        assert_eq!(read(&file), None);
        let key = read_or_create(&file).unwrap();
        assert_eq!(key.len(), 64);
        assert_eq!(read_or_create(&file).unwrap(), key);
        assert!(matches(&key, &key));
        assert!(!matches(&key, &key[..63]));
        assert!(!matches(&key, &random()));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
