//! whisper.cpp `whisper-cli` driver: runs with full JSON output split on words, parses word-level
//! timestamps into `Word[]`, tightens boundaries against audio energy, marks fillers and inserts
//! silence tokens for gaps >= threshold.

use crate::audio;
use crate::bins::{command, Bins};
use crate::model::{Progress, ProgressFn, Transcript, Word, WordKind};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::Stdio;

pub struct TranscribeOptions {
    pub model_path: PathBuf,
    /// "en", "auto", or any whisper language code
    pub language: String,
    /// insert a silence token for gaps >= this many seconds
    pub silence_threshold: f64,
    pub threads: usize,
    pub media_duration: f64,
    /// `--dtw` alignment-head preset for the model (e.g. "base.en"); enables token-level timestamps
    pub dtw: Option<String>,
}

/// Single-word disfluencies. Multi-word ones ("you know") are handled by the clean-up panel.
pub const FILLERS: &[&str] = &[
    "um", "umm", "ummm", "uh", "uhh", "uhm", "erm", "er", "err", "ah", "ahh", "hmm", "hm", "mm", "mmm", "mhm",
    // de / fr / es / sk common ones
    "äh", "ähm", "euh", "eh", "este", "ehm", "hmmm",
];

/// Whisper tends to drop disfluencies; a verbatim-style initial prompt keeps "um"/"uh" in the output.
const VERBATIM_PROMPT: &str = "Umm, so, uh, let me think. Hmm... okay, here's what I, um, wanted to say.";

pub fn normalize(text: &str) -> String {
    text.trim()
        .trim_matches(|c: char| !c.is_alphanumeric() && c != '\'')
        .to_lowercase()
}

pub fn is_filler(text: &str) -> bool {
    let n = normalize(text);
    FILLERS.contains(&n.as_str())
}

struct RawWord {
    text: String,
    start: f64,
    end: f64,
    p: Option<f64>,
}

fn run_once(
    exe: &Path,
    wav: &Path,
    out_base: &Path,
    opts: &TranscribeOptions,
    on_progress: ProgressFn,
) -> Result<(), String> {
    let mut cmd = command(exe);
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir); // DLLs (ggml-*.dll) are resolved next to the exe
    }
    cmd.arg("-m").arg(&opts.model_path)
        .arg("-f").arg(wav)
        .args(["-l", &opts.language])
        .args(["-t", &opts.threads.to_string()])
        .args(["-ojf", "-pp"])
        .args(["--prompt", VERBATIM_PROMPT])
        .arg("-of").arg(out_base);
    if let Some(d) = &opts.dtw {
        // DTW token timestamps are far tighter than the timestamp-token offsets; they need flash attention off.
        cmd.args(["-dtw", d, "-nfa"]);
    }
    cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("could not start {}: {e}", exe.display()))?;

    // stdout carries the transcript lines; drain it so the pipe never blocks.
    let mut stdout = child.stdout.take().unwrap();
    let out_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stdout.read_to_string(&mut s);
        s
    });
    let mut tail: Vec<String> = Vec::new();
    let stderr = child.stderr.take().unwrap();
    for line in BufReader::new(stderr).lines().map_while(Result::ok) {
        // "whisper_print_progress_callback: progress =  40%"
        if let Some(idx) = line.find("progress =") {
            let pct: String = line[idx + 10..].chars().filter(|c| c.is_ascii_digit()).collect();
            if let Ok(p) = pct.parse::<f64>() {
                on_progress(Progress::new("transcribe", (p / 100.0).min(0.99), "Transcribing"));
            }
        } else if line.contains("using CUDA") || line.contains("CUDA0") {
            on_progress(Progress::new("transcribe", -1.0, "Transcribing on GPU"));
        }
        tail.push(line);
        if tail.len() > 30 {
            tail.remove(0);
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = out_thread.join();
    if !status.success() {
        return Err(format!("whisper-cli exited with {status}:\n{}", tail.join("\n")));
    }
    Ok(())
}

fn parse_json(path: &Path) -> Result<(String, Vec<RawWord>), String> {
    // Token text can contain partial UTF-8 sequences; read lossily.
    let bytes = std::fs::read(path).map_err(|e| format!("read whisper json: {e}"))?;
    let text = String::from_utf8_lossy(&bytes);
    let v: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("parse whisper json: {e}"))?;
    let language = v["result"]["language"].as_str().unwrap_or("en").to_string();

    // Build words from tokens: a token with a leading space starts a new word; others glue on
    // (punctuation, "m" in "Umm", "'t"). The word's anchor time is the DTW time of its first token
    // (centiseconds) when available, else the token offset. Ends are fixed up afterwards.
    struct Acc { text: String, anchor: f64, seg_end: f64, ps: Vec<f64> }
    let mut acc: Vec<Acc> = Vec::new();
    for seg in v["transcription"].as_array().cloned().unwrap_or_default() {
        let seg_end = seg["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0;
        let mut first_in_seg = true;
        for tk in seg["tokens"].as_array().cloned().unwrap_or_default() {
            let t = tk["text"].as_str().unwrap_or("");
            if t.starts_with("[_") || t.starts_with("<|") || t.is_empty() {
                continue;
            }
            let dtw = tk["t_dtw"].as_f64().unwrap_or(-1.0);
            let anchor = if dtw >= 0.0 { dtw / 100.0 } else { tk["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0 };
            let p = tk["p"].as_f64();
            let starts_word = t.starts_with(' ') || first_in_seg || acc.is_empty();
            let is_punct = t.trim().chars().all(|c| !c.is_alphanumeric());
            first_in_seg = false;
            if starts_word && !(is_punct && !acc.is_empty()) {
                acc.push(Acc { text: t.trim().to_string(), anchor, seg_end, ps: p.into_iter().collect() });
            } else if let Some(last) = acc.last_mut() {
                last.text.push_str(t.trim_start());
                if !is_punct {
                    last.ps.extend(p);
                }
                last.seg_end = seg_end;
            }
        }
    }
    let mut words = Vec::new();
    for (i, a) in acc.iter().enumerate() {
        let t = a.text.trim();
        if t.is_empty() || (t.starts_with('[') && t.ends_with(']')) || (t.starts_with('(') && t.ends_with(')')) {
            continue; // [BLANK_AUDIO], (music) ...
        }
        let next = acc.get(i + 1).map(|n| n.anchor).unwrap_or(f64::INFINITY);
        let end = next.min(a.seg_end.max(a.anchor + 0.1)).min(a.anchor + 1.5);
        let p = if a.ps.is_empty() { None } else { Some(a.ps.iter().sum::<f64>() / a.ps.len() as f64) };
        words.push(RawWord { text: t.to_string(), start: a.anchor, end, p });
    }
    Ok((language, words))
}

/// Merge punctuation-only tokens into the previous word and repair zero/negative lengths.
fn clean_words(raw: Vec<RawWord>) -> Vec<RawWord> {
    let mut out: Vec<RawWord> = Vec::new();
    for w in raw {
        let punct_only = w.text.chars().all(|c| !c.is_alphanumeric());
        if punct_only {
            if let Some(prev) = out.last_mut() {
                prev.text.push_str(&w.text);
                prev.end = prev.end.max(w.end.min(prev.end + 0.2));
            }
            continue;
        }
        // whisper joins contractions oddly ("don" + "'t"): glue a leading-apostrophe token
        if w.text.starts_with('\'') && !out.is_empty() {
            let prev = out.last_mut().unwrap();
            prev.text.push_str(&w.text);
            prev.end = w.end.max(prev.end);
            continue;
        }
        out.push(w);
    }
    for i in 0..out.len() {
        if i > 0 && out[i].start < out[i - 1].end {
            // overlap: split the difference
            let mid = (out[i].start + out[i - 1].end) / 2.0;
            out[i - 1].end = mid.max(out[i - 1].start);
            out[i].start = mid;
        }
        if out[i].end <= out[i].start {
            out[i].end = out[i].start + 0.08;
        }
    }
    out
}

/// Align word edges with the audio using 10 ms energy frames:
/// - DTW anchors land ~0.1-0.2 s after the true onset: pull each start back to the voiced onset
///   when a silence is close behind it, otherwise by a small constant lag;
/// - trim word ends (and starts) that sit in silence.
fn refine_with_energy(words: &mut [RawWord], db: &[f32], thr: f32) {
    let n = db.len();
    let frame = |t: f64| -> usize { ((t / audio::HOP).max(0.0) as usize).min(n.saturating_sub(1)) };
    let voiced = |t: f64| -> bool {
        let i = (t / audio::HOP) as usize;
        i < n && db[i] >= thr
    };
    const MIN_LEN: f64 = 0.06;
    const LAG: f64 = 0.06;
    const SNAP: f64 = 0.35;
    for i in 0..words.len() {
        let floor = if i > 0 { words[i - 1].start + MIN_LEN } else { 0.0 };
        let mut s = (words[i].start - LAG).max(floor);
        // snap back to the onset of the voiced run containing s (if that onset is close)
        if voiced(s) {
            let mut j = frame(s);
            let lim = frame((s - SNAP).max(floor));
            while j > lim && db[j - 1] >= thr {
                j -= 1;
            }
            if j > lim || j == 0 {
                s = (j as f64 * audio::HOP).max(floor);
            }
        } else {
            // in silence: move forward to the next voiced frame, but not past the word end
            let mut t = s;
            while t < words[i].end - MIN_LEN && !voiced(t) {
                t += audio::HOP;
            }
            if voiced(t) {
                s = t;
            }
        }
        words[i].start = s;
        if words[i].end < s + MIN_LEN {
            words[i].end = s + MIN_LEN;
        }
        if i > 0 && words[i - 1].end > s {
            words[i - 1].end = s.max(words[i - 1].start + 0.02);
        }
    }
    for w in words.iter_mut() {
        while w.end - w.start > MIN_LEN && !voiced(w.end - audio::HOP) {
            w.end -= audio::HOP;
        }
    }
}

fn build_transcript(language: String, raw: Vec<RawWord>, opts: &TranscribeOptions) -> Transcript {
    let dur = opts.media_duration.max(raw.last().map(|w| w.end).unwrap_or(0.0));
    let mut words: Vec<Word> = Vec::new();
    let mut cursor = 0.0f64;
    let push_silence = |words: &mut Vec<Word>, a: f64, b: f64| {
        if b - a >= opts.silence_threshold {
            words.push(Word {
                id: String::new(),
                text: String::new(),
                start: a,
                end: b,
                confidence: None,
                deleted: false,
                kind: WordKind::Silence,
                speaker: None,
            });
        }
    };
    for w in raw {
        push_silence(&mut words, cursor, w.start);
        words.push(Word {
            id: String::new(),
            kind: if is_filler(&w.text) { WordKind::Filler } else { WordKind::Word },
            text: w.text,
            start: round3(w.start),
            end: round3(w.end),
            confidence: w.p.map(|p| (p * 1000.0).round() / 1000.0),
            deleted: false,
            speaker: None,
        });
        cursor = w.end;
    }
    push_silence(&mut words, cursor, dur);
    for (i, w) in words.iter_mut().enumerate() {
        w.id = format!("w_{i:06}");
        w.start = round3(w.start);
        w.end = round3(w.end);
    }
    Transcript { language, words, media_duration: round3(dur) }
}

fn round3(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

/// Transcribe a 16 kHz mono wav. Tries each whisper-cli build in order (GPU first, CPU fallback).
pub fn transcribe(bins: &Bins, wav: &Path, opts: &TranscribeOptions, on_progress: ProgressFn) -> Result<Transcript, String> {
    if !opts.model_path.is_file() {
        return Err(format!("model not found: {}", opts.model_path.display()));
    }
    let out_base = wav.with_extension("whisper");
    let json_path = out_base.with_extension("whisper.json");
    let mut errors = Vec::new();
    let mut ok = false;
    for exe in &bins.whisper {
        let _ = std::fs::remove_file(&json_path);
        on_progress(Progress::new("transcribe", 0.0, format!("Starting {}", short(exe))));
        match run_once(exe, wav, &out_base, opts, on_progress) {
            Ok(()) if json_path.is_file() => {
                ok = true;
                break;
            }
            Ok(()) => errors.push(format!("{}: no JSON written", exe.display())),
            Err(e) => errors.push(e),
        }
    }
    if !ok {
        return Err(format!("Transcription failed.\n{}", errors.join("\n---\n")));
    }
    let (language, raw) = parse_json(&json_path)?;
    let _ = std::fs::remove_file(&json_path);
    let mut raw = clean_words(raw);
    if let Ok(pcm) = audio::read_wav(wav) {
        let db = audio::frame_db(&pcm);
        let thr = audio::speech_threshold(&db);
        refine_with_energy(&mut raw, &db, thr);
    }
    on_progress(Progress::new("transcribe", 1.0, "Transcript ready"));
    Ok(build_transcript(language, raw, opts))
}

fn short(p: &Path) -> String {
    let dir = p.parent().and_then(|d| d.file_name()).map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    match dir.as_str() {
        "whisper" => "whisper.cpp (GPU build)".into(),
        "whisper-cpu" => "whisper.cpp (CPU)".into(),
        _ => "whisper.cpp".into(),
    }
}
