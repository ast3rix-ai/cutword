//! End-to-end operations shared by the Tauri commands and the headless CLI.

use crate::bins::Bins;
use crate::model::{Progress, ProgressFn, Transcript};
use crate::{audio, media, models, whisper};
use std::path::{Path, PathBuf};

pub struct TranscribeRequest<'a> {
    pub path: &'a str,
    pub model: &'a str,
    pub language: &'a str,
    pub silence_threshold: f64,
    pub models_dir: &'a Path,
    pub cache_dir: &'a Path,
}

/// Stable cache name for a media file's extracted wav (path + size + mtime).
pub fn wav_cache_path(cache_dir: &Path, media: &str) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    media.hash(&mut h);
    if let Ok(m) = std::fs::metadata(media) {
        m.len().hash(&mut h);
        if let Ok(t) = m.modified() {
            t.hash(&mut h);
        }
    }
    cache_dir.join(format!("audio-{:016x}.wav", h.finish()))
}

pub fn ensure_wav(bins: &Bins, cache_dir: &Path, path: &str, duration: f64, on_progress: ProgressFn) -> Result<PathBuf, String> {
    std::fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let wav = wav_cache_path(cache_dir, path);
    if wav.is_file() {
        return Ok(wav);
    }
    let tmp = wav.with_extension("tmp.wav");
    on_progress(Progress::new("extract", 0.0, "Extracting audio"));
    let cb = |p: f64| on_progress(Progress::new("extract", p, "Extracting audio"));
    media::extract_wav(bins, path, &tmp, duration, &cb)?;
    std::fs::rename(&tmp, &wav).map_err(|e| e.to_string())?;
    Ok(wav)
}

pub fn transcribe_file(bins: &Bins, req: &TranscribeRequest, on_progress: ProgressFn) -> Result<Transcript, String> {
    whisper::reset_cancel();
    let info = media::probe(bins, req.path)?;
    if !info.has_audio {
        return Err("This file has no audio track to transcribe.".into());
    }
    let model_path = models::ensure(req.models_dir, req.model, on_progress)?;
    let wav = ensure_wav(bins, req.cache_dir, req.path, info.duration, on_progress)?;
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8);
    let opts = whisper::TranscribeOptions {
        model_path,
        language: req.language.to_string(),
        silence_threshold: req.silence_threshold,
        threads,
        media_duration: info.duration,
        dtw: if std::env::var("CUTWORD_NO_DTW").is_ok() { None } else { models::dtw_preset(req.model) },
    };
    whisper::transcribe(bins, &wav, &opts, on_progress)
}

pub fn peaks(bins: &Bins, cache_dir: &Path, path: &str, buckets: usize) -> Result<Vec<f32>, String> {
    let info = media::probe(bins, path)?;
    let wav = ensure_wav(bins, cache_dir, path, info.duration, &|_| {})?;
    let pcm = audio::read_wav(&wav)?;
    Ok(audio::peaks(&pcm, buckets))
}
