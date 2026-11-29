//! whisper ggml model catalogue + first-run download (huggingface ggerganov/whisper.cpp) with progress.

use crate::model::{Progress, ProgressFn};
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub struct ModelDef {
    pub id: &'static str,
    pub label: &'static str,
    pub size_mb: u32,
    pub multilingual: bool,
    pub note: &'static str,
}

pub const MODELS: &[ModelDef] = &[
    ModelDef { id: "base.en", label: "Base (English) - fastest", size_mb: 148, multilingual: false, note: "Good for clear English speech." },
    ModelDef { id: "small", label: "Small (multilingual)", size_mb: 488, multilingual: true, note: "Better accuracy, 99 languages." },
    ModelDef { id: "large-v3-turbo", label: "Large v3 Turbo (multilingual)", size_mb: 1624, multilingual: true, note: "Best accuracy. Use with a GPU." },
];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: String,
    pub label: String,
    pub size_mb: u32,
    pub multilingual: bool,
    pub note: String,
    pub installed: bool,
    pub path: String,
}

/// whisper.cpp `--dtw` alignment-head preset for each model id.
pub fn dtw_preset(id: &str) -> Option<String> {
    match id {
        "base.en" => Some("base.en".into()),
        "small" => Some("small".into()),
        "large-v3-turbo" => Some("large.v3.turbo".into()),
        _ => None,
    }
}

pub fn file_name(id: &str) -> String {
    format!("ggml-{id}.bin")
}

pub fn url(id: &str) -> String {
    format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{}", file_name(id))
}

pub fn path(dir: &Path, id: &str) -> PathBuf {
    dir.join(file_name(id))
}

pub fn list(dir: &Path) -> Vec<ModelStatus> {
    MODELS
        .iter()
        .map(|m| {
            let p = path(dir, m.id);
            ModelStatus {
                id: m.id.into(),
                label: m.label.into(),
                size_mb: m.size_mb,
                multilingual: m.multilingual,
                note: m.note.into(),
                installed: p.is_file() && p.metadata().map(|x| x.len() > 1_000_000).unwrap_or(false),
                path: p.to_string_lossy().into_owned(),
            }
        })
        .collect()
}

/// Returns the model path, downloading it first if missing.
pub fn ensure(dir: &Path, id: &str, on_progress: ProgressFn) -> Result<PathBuf, String> {
    if !MODELS.iter().any(|m| m.id == id) {
        return Err(format!("unknown model '{id}'"));
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let dest = path(dir, id);
    if dest.is_file() && dest.metadata().map(|m| m.len() > 1_000_000).unwrap_or(false) {
        return Ok(dest);
    }
    let part = dest.with_extension("bin.part");
    on_progress(Progress::new("model", 0.0, format!("Downloading model {id}")));
    let client = reqwest::blocking::Client::builder()
        .user_agent("cutword-desktop")
        .timeout(None)
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(url(id)).send().map_err(|e| format!("model download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("model download failed: HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0) as f64;
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 1 << 16];
    let mut done = 0f64;
    let mut last = -1.0;
    loop {
        let n = resp.read(&mut buf).map_err(|e| format!("model download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as f64;
        if total > 0.0 {
            let p = done / total;
            if p - last >= 0.005 {
                last = p;
                on_progress(Progress::new(
                    "model",
                    p,
                    format!("Downloading model {id} - {:.0} / {:.0} MB", done / 1e6, total / 1e6),
                ));
            }
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    if total > 0.0 && (done - total).abs() > 1.0 {
        return Err("model download incomplete".into());
    }
    std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
    on_progress(Progress::new("model", 1.0, "Model ready"));
    Ok(dest)
}

/// Default data dir matching Tauri's app_data_dir for identifier `app.cutword.desktop` (used by the CLI).
pub fn default_data_dir() -> PathBuf {
    const ID: &str = "app.cutword.desktop";
    if cfg!(windows) {
        std::env::var("APPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir()).join(ID)
    } else if cfg!(target_os = "macos") {
        std::env::var("HOME").map(PathBuf::from).unwrap_or_default().join("Library/Application Support").join(ID)
    } else {
        std::env::var("XDG_DATA_HOME").map(PathBuf::from)
            .unwrap_or_else(|_| std::env::var("HOME").map(PathBuf::from).unwrap_or_default().join(".local/share"))
            .join(ID)
    }
}

/// Default local (non-roaming) data dir matching Tauri's app_local_data_dir (used by the CLI for the
/// GPU pack). `CUTWORD_LOCAL_DATA_DIR` overrides it so tests can install into a scratch folder.
pub fn default_local_data_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("CUTWORD_LOCAL_DATA_DIR") {
        return PathBuf::from(d);
    }
    const ID: &str = "app.cutword.desktop";
    if cfg!(windows) {
        std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir()).join(ID)
    } else {
        default_data_dir()
    }
}
