//! whisper.cpp `whisper-cli` driver: runs with full JSON output split on words, parses word-level
//! timestamps into `Word[]`, tightens boundaries against audio energy, marks fillers and inserts
//! silence tokens for gaps >= threshold.

use crate::audio;
use crate::bins::{command, Bins};
use crate::model::{Progress, ProgressFn, Transcript, Word, WordKind};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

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

/// Non-speech tags whisper writes in brackets: "[clears throat]", "[chuckles]", "(laughs)".
pub fn is_non_speech(text: &str) -> bool {
    let t = text.trim().trim_end_matches(['.', ',', '!', '?']);
    (t.starts_with('[') && t.ends_with(']')) || (t.starts_with('(') && t.ends_with(')'))
}

/// Tags that stand for silence or for content, not for a sound to cut: dropped from the transcript.
fn is_ignored_tag(text: &str) -> bool {
    let n: String = text.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    matches!(n.as_str(), "" | "blankaudio" | "silence" | "music" | "nospeech" | "noaudio")
}

/// Words after which "um"/"uh" is being talked about, not said ("every little um and every mistake").
const MENTION_BEFORE: &[&str] = &["a", "an", "the", "every", "each", "any", "little", "single", "word", "say", "says", "said", "saying"];
const CONJUNCTIONS: &[&str] = &["and", "or", "but", "nor"];

/// A filler word is a hesitation unless it is quoted, or sits between an article/adjective and a
/// conjunction without punctuation ("every um and", "a little uh or"): then it is a mention.
pub fn is_hesitation(prev: Option<&str>, text: &str, next: Option<&str>) -> bool {
    if text.contains(['"', '\u{201C}', '\u{201D}']) {
        return false;
    }
    let ends_punct = |s: &str| s.trim_end().ends_with([',', '.', '!', '?', ';', ':', '-', '\u{2014}', '\u{2026}']);
    let (Some(p), Some(n)) = (prev, next) else { return true };
    let mention = !ends_punct(p) && MENTION_BEFORE.contains(&normalize(p).as_str()) && CONJUNCTIONS.contains(&normalize(n).as_str());
    !mention
}

pub const CANCELLED_MSG: &str = "Transcription cancelled.";
static RUNNING: Mutex<Option<Child>> = Mutex::new(None);
static CANCELLED: AtomicBool = AtomicBool::new(false);

/// Clear the cancel flag at the start of a new transcription.
pub fn reset_cancel() {
    CANCELLED.store(false, Ordering::SeqCst);
}

pub fn is_cancelled() -> bool {
    CANCELLED.load(Ordering::SeqCst)
}

/// Stop the running transcription: kills whisper-cli if it is running and keeps the CPU fallback
/// from starting. Returns true when a process was killed.
pub fn cancel() -> bool {
    CANCELLED.store(true, Ordering::SeqCst);
    match RUNNING.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        Some(child) => child.kill().is_ok(),
        None => false,
    }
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
    let stderr = child.stderr.take().unwrap();
    // Park the child where `cancel()` can kill it; reading stderr below ends when it exits.
    *RUNNING.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
    if is_cancelled() {
        cancel();
    }
    let out_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stdout.read_to_string(&mut s);
        s
    });
    let mut tail: Vec<String> = Vec::new();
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
    let child = RUNNING.lock().unwrap_or_else(|e| e.into_inner()).take();
    let status = match child {
        Some(mut c) => c.wait().map_err(|e| e.to_string())?,
        None => return Err(CANCELLED_MSG.into()),
    };
    let _ = out_thread.join();
    if is_cancelled() {
        return Err(CANCELLED_MSG.into());
    }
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
    // Bracket depth: a tag like "[clears throat]" arrives as " [", "cle", "ars", " throat", "]" and
    // becomes one token, never glued onto the previous word.
    let mut depth = 0i32;
    let balance = |s: &str| s.chars().filter(|c| matches!(c, '[' | '(')).count() as i32 - s.chars().filter(|c| matches!(c, ']' | ')')).count() as i32;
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
            if depth > 0 {
                if let Some(last) = acc.last_mut() {
                    last.text.push_str(t);
                    last.seg_end = seg_end;
                }
                depth = (depth + balance(t)).max(0);
                first_in_seg = false;
                continue;
            }
            if t.trim_start().starts_with(['[', '(']) {
                acc.push(Acc { text: t.trim().to_string(), anchor, seg_end, ps: Vec::new() });
                depth = balance(t).max(0);
                first_in_seg = false;
                continue;
            }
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
        if t.is_empty() || (is_non_speech(t) && is_ignored_tag(t)) {
            continue; // [BLANK_AUDIO], (music) ...; "[clears throat]" stays as a non-speech token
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
    let kinds: Vec<WordKind> = (0..raw.len()).map(|i| classify(&raw, i)).collect();
    for (w, kind) in raw.into_iter().zip(kinds) {
        push_silence(&mut words, cursor, w.start);
        words.push(Word {
            id: String::new(),
            kind,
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

/// A non-speech tag ("[clears throat]") is often quiet or unvoiced, so energy refinement squeezes
/// it to a sliver. Let it own the gap between its neighbours so cutting it removes the sound.
fn widen_non_speech(words: &mut [RawWord]) {
    const MAX_GAP: f64 = 2.0;
    for i in 0..words.len() {
        if !is_non_speech(&words[i].text) {
            continue;
        }
        if i > 0 && words[i].start - words[i - 1].end < MAX_GAP {
            words[i].start = words[i].start.min(words[i - 1].end);
        }
        if let Some(next) = words.get(i + 1) {
            if next.start - words[i].end < MAX_GAP {
                words[i].end = words[i].end.max(next.start);
            }
        }
    }
}

/// Non-speech tags and hesitation fillers are `Filler` (Remove fillers cuts them); a mentioned
/// "um" stays a `Word`.
fn classify(raw: &[RawWord], i: usize) -> WordKind {
    let text = raw[i].text.as_str();
    if is_non_speech(text) {
        return WordKind::Filler;
    }
    if is_filler(text) {
        let prev = i.checked_sub(1).map(|j| raw[j].text.as_str());
        let next = raw.get(i + 1).map(|w| w.text.as_str());
        if is_hesitation(prev, text, next) {
            return WordKind::Filler;
        }
    }
    WordKind::Word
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
        if is_cancelled() {
            return Err(CANCELLED_MSG.into());
        }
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
    widen_non_speech(&mut raw);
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

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(texts: &[&str]) -> Vec<RawWord> {
        texts.iter().enumerate().map(|(i, t)| RawWord { text: t.to_string(), start: i as f64, end: i as f64 + 0.5, p: None }).collect()
    }

    fn kinds(texts: &[&str]) -> Vec<WordKind> {
        let r = raw(texts);
        (0..r.len()).map(|i| classify(&r, i)).collect()
    }

    #[test]
    fn non_speech_tags_are_fillers() {
        assert_eq!(kinds(&["words.", "[chuckles]", "That's"]), vec![WordKind::Word, WordKind::Filler, WordKind::Word]);
        assert_eq!(kinds(&["(laughs)"]), vec![WordKind::Filler]);
        assert!(is_non_speech("[clears throat]"));
        assert!(!is_non_speech("throat]"));
        assert!(is_ignored_tag("[BLANK_AUDIO]"));
        assert!(!is_ignored_tag("[clears throat]"));
    }

    #[test]
    fn mentioned_um_is_a_word() {
        let k = kinds(&["for", "every", "little", "um", "and", "every", "mistake."]);
        assert_eq!(k[3], WordKind::Word);
        let k = kinds(&["hunting", "for", "every", "um", "and", "every", "mistake."]);
        assert_eq!(k[3], WordKind::Word);
    }

    #[test]
    fn hesitations_are_fillers() {
        let k = kinds(&["Okay,", "so,", "um,", "the", "hardest"]);
        assert_eq!(k[2], WordKind::Filler);
        let k = kinds(&["Um", "and", "then"]); // clause start
        assert_eq!(k[0], WordKind::Filler);
        let k = kinds(&["went", "to", "the", "uh", "store."]); // not followed by a conjunction
        assert_eq!(k[3], WordKind::Filler);
        let k = kinds(&["and", "uh", "we", "went"]);
        assert_eq!(k[1], WordKind::Filler);
    }

    #[test]
    fn bracket_tags_parse_as_one_token() {
        let json = r#"{"result":{"language":"en"},"transcription":[
          {"offsets":{"from":15160,"to":17500},"tokens":[{"text":" redo","t_dtw":1702},{"text":" that","t_dtw":1730},{"text":".","t_dtw":1766}]},
          {"offsets":{"from":17500,"to":18560},"tokens":[{"text":" [","t_dtw":1768},{"text":"cle","t_dtw":1768},{"text":"ars","t_dtw":1808},{"text":" throat","t_dtw":1808},{"text":"]","t_dtw":1808},{"text":"[_TT_928]","t_dtw":-1}]},
          {"offsets":{"from":18560,"to":20000},"tokens":[{"text":" You","t_dtw":1880},{"text":" [","t_dtw":1900},{"text":"BLANK","t_dtw":1900},{"text":"_AUDIO","t_dtw":1900},{"text":"]","t_dtw":1900}]}
        ]}"#;
        let dir = std::env::temp_dir().join(format!("cutword-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("w.json");
        std::fs::write(&p, json).unwrap();
        let (_, words) = parse_json(&p).unwrap();
        let texts: Vec<&str> = words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(texts, vec!["redo", "that.", "[clears throat]", "You"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn non_speech_owns_the_gap() {
        let mut w = raw(&["that.", "[clears throat]", "You"]);
        w[0].end = 17.36;
        w[1].start = 17.66;
        w[1].end = 18.13;
        w[2].start = 18.73;
        widen_non_speech(&mut w);
        assert_eq!((w[1].start, w[1].end), (17.36, 18.73));
    }

    #[test]
    fn cancel_flag_resets() {
        reset_cancel();
        assert!(!is_cancelled());
        assert!(!cancel()); // nothing running
        assert!(is_cancelled());
        reset_cancel();
        assert!(!is_cancelled());
    }
}
