//! Rust mirror of the shared data contract in `src/types.ts`. Field names serialize to camelCase.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WordKind {
    Word,
    Filler,
    Silence,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub id: String,
    pub text: String,
    pub start: f64,
    pub end: f64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub confidence: Option<f64>,
    pub deleted: bool,
    pub kind: WordKind,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub speaker: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub language: String,
    pub words: Vec<Word>,
    pub media_duration: f64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct KeepRange {
    pub start: f64,
    pub end: f64,
}

/// Progress event payload streamed to the UI on `cutword://progress`.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// "model" | "extract" | "transcribe" | "export"
    pub stage: String,
    /// 0..1, or -1 when indeterminate
    pub progress: f64,
    pub message: String,
}

impl Progress {
    pub fn new(stage: &str, progress: f64, message: impl Into<String>) -> Self {
        Self { stage: stage.into(), progress, message: message.into() }
    }
}

pub type ProgressFn<'a> = &'a (dyn Fn(Progress) + Send + Sync);
