//! Versioned script store, kept in one JSON file in the data directory. Every save
//! creates a new revision, like nGrinder's SVN-backed script repository.

use crate::api::{ScriptEntry, ScriptFile, ScriptRevision};
use crate::now_ms;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone)]
struct Revision {
    revision: u64,
    at_unix_ms: u64,
    message: String,
    content: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Node {
    Dir { at_unix_ms: u64 },
    File { revisions: Vec<Revision> },
}

#[derive(Serialize, Deserialize, Default)]
struct Data {
    nodes: BTreeMap<String, Node>,
}

pub struct ScriptStore {
    file: Option<PathBuf>,
    data: Data,
}

/// Normalizes a user path: no leading/trailing slashes, no empty or `..` parts.
pub fn clean_path(p: &str) -> Result<String> {
    let parts: Vec<&str> = p.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        bail!("The path is empty");
    }
    if parts.iter().any(|s| *s == "." || *s == "..") {
        bail!("The path can't contain . or ..");
    }
    Ok(parts.join("/"))
}

impl ScriptStore {
    pub fn open(dir: Option<&Path>) -> Result<Self> {
        let file = dir.map(|d| d.join("scripts.json"));
        let data = match &file {
            Some(f) if f.exists() => serde_json::from_slice(
                &std::fs::read(f).with_context(|| format!("cannot read {}", f.display()))?,
            )
            .with_context(|| format!("corrupt {}", f.display()))?,
            _ => Data::default(),
        };
        let mut s = Self { file, data };
        if s.data.nodes.is_empty() {
            s.save(
                "examples/basic.lua",
                include_str!("../../../examples/basic.lua"),
                "Example",
            )?;
            s.save(
                "examples/max_rps.lua",
                include_str!("../../../examples/max_rps.lua"),
                "Example",
            )?;
        }
        Ok(s)
    }

    fn persist(&self) -> Result<()> {
        if let Some(f) = &self.file {
            let tmp = f.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec(&self.data)?)?;
            std::fs::rename(&tmp, f)?;
        }
        Ok(())
    }

    fn ensure_parents(&mut self, path: &str) -> Result<()> {
        let parts: Vec<&str> = path.split('/').collect();
        for i in 1..parts.len() {
            let dir = parts[..i].join("/");
            match self.data.nodes.get(&dir) {
                Some(Node::File { .. }) => {
                    bail!("{dir} is a file, so it can't be used as a folder")
                }
                Some(Node::Dir { .. }) => {}
                None => {
                    self.data.nodes.insert(
                        dir,
                        Node::Dir {
                            at_unix_ms: now_ms(),
                        },
                    );
                }
            }
        }
        Ok(())
    }

    pub fn list(&self) -> Vec<ScriptEntry> {
        self.data
            .nodes
            .iter()
            .map(|(path, n)| match n {
                Node::Dir { at_unix_ms } => ScriptEntry {
                    path: path.clone(),
                    kind: "dir".into(),
                    size: 0,
                    revision: 0,
                    modified_at_unix_ms: *at_unix_ms,
                    message: String::new(),
                },
                Node::File { revisions } => {
                    let r = revisions.last().expect("file has a revision");
                    ScriptEntry {
                        path: path.clone(),
                        kind: "file".into(),
                        size: r.content.len() as u64,
                        revision: r.revision,
                        modified_at_unix_ms: r.at_unix_ms,
                        message: r.message.clone(),
                    }
                }
            })
            .collect()
    }

    pub fn get(&self, path: &str, revision: Option<u64>) -> Result<ScriptFile> {
        let path = clean_path(path)?;
        let Some(Node::File { revisions }) = self.data.nodes.get(&path) else {
            bail!("Script {path} not found");
        };
        let r = match revision {
            Some(n) => revisions
                .iter()
                .find(|r| r.revision == n)
                .with_context(|| format!("{path} has no revision {n}"))?,
            None => revisions.last().expect("file has a revision"),
        };
        Ok(ScriptFile {
            path,
            content: r.content.clone(),
            revision: r.revision,
        })
    }

    pub fn save(&mut self, path: &str, content: &str, message: &str) -> Result<u64> {
        let path = clean_path(path)?;
        if matches!(self.data.nodes.get(&path), Some(Node::Dir { .. })) {
            bail!("{path} is a folder");
        }
        self.ensure_parents(&path)?;
        let node = self
            .data
            .nodes
            .entry(path)
            .or_insert(Node::File { revisions: vec![] });
        let Node::File { revisions } = node else {
            unreachable!()
        };
        let revision = revisions.last().map_or(0, |r| r.revision) + 1;
        revisions.push(Revision {
            revision,
            at_unix_ms: now_ms(),
            message: message.to_string(),
            content: content.to_string(),
        });
        self.persist()?;
        Ok(revision)
    }

    pub fn create_folder(&mut self, path: &str) -> Result<()> {
        let path = clean_path(path)?;
        if self.data.nodes.contains_key(&path) {
            bail!("{path} already exists");
        }
        self.ensure_parents(&path)?;
        self.data.nodes.insert(
            path,
            Node::Dir {
                at_unix_ms: now_ms(),
            },
        );
        self.persist()
    }

    pub fn delete(&mut self, paths: &[String]) -> Result<()> {
        for p in paths {
            let p = clean_path(p)?;
            let prefix = format!("{p}/");
            self.data
                .nodes
                .retain(|k, _| k != &p && !k.starts_with(&prefix));
        }
        self.persist()
    }

    pub fn revisions(&self, path: &str) -> Result<Vec<ScriptRevision>> {
        let path = clean_path(path)?;
        let Some(Node::File { revisions }) = self.data.nodes.get(&path) else {
            bail!("Script {path} not found");
        };
        Ok(revisions
            .iter()
            .rev()
            .map(|r| ScriptRevision {
                revision: r.revision,
                at_unix_ms: r.at_unix_ms,
                message: r.message.clone(),
            })
            .collect())
    }
}
