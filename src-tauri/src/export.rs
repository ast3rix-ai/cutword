//! Export: keep ranges -> trim/atrim + concat filter graph -> H.264/AAC MP4.
//! NVENC first, libx264 fallback. Optional centre-crop reframe and burned-in ASS captions.

use crate::bins::Bins;
use crate::media::{run_ffmpeg, MediaInfo};
use crate::model::{KeepRange, Progress, ProgressFn};
use serde::{Deserialize, Serialize};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub input: String,
    pub output: String,
    pub ranges: Vec<KeepRange>,
    /// "source" | "9:16" | "1:1" | "16:9"
    #[serde(default = "default_aspect")]
    pub aspect: String,
    /// optional .ass file to burn in (times must be in OUTPUT time)
    #[serde(default)]
    pub ass_path: Option<String>,
    #[serde(default = "yes")]
    pub prefer_nvenc: bool,
}
fn default_aspect() -> String { "source".into() }
fn yes() -> bool { true }

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub output: String,
    pub encoder: String,
    pub duration: f64,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// Output frame size for a centre crop to `aspect` (even numbers, as H.264 needs).
pub fn output_size(w: u32, h: u32, aspect: &str) -> (u32, u32, u32, u32) {
    let ratio = match aspect {
        "9:16" => Some(9.0 / 16.0),
        "1:1" => Some(1.0),
        "16:9" => Some(16.0 / 9.0),
        _ => None,
    };
    let even = |x: f64| ((x / 2.0).floor() * 2.0).max(2.0) as u32;
    match ratio {
        None => (even(w as f64), even(h as f64), 0, 0),
        Some(r) => {
            let (cw, ch) = if (w as f64) / (h as f64) > r {
                (even(h as f64 * r), even(h as f64))
            } else {
                (even(w as f64), even(w as f64 / r))
            };
            (cw, ch, (w - cw) / 2, (h - ch) / 2)
        }
    }
}

fn f(x: f64) -> String {
    format!("{x:.6}")
}

fn build_filter(info: &MediaInfo, ranges: &[KeepRange], aspect: &str, has_ass: bool) -> (String, bool, bool, Option<(u32, u32)>) {
    let v = info.has_video;
    let a = info.has_audio;
    let mut g = String::new();
    let fade: f64 = 0.008; // 8 ms fades at every join: no clicks
    for (i, r) in ranges.iter().enumerate() {
        if v {
            let _ = writeln!(g, "[0:v:0]trim=start={}:end={},setpts=PTS-STARTPTS[v{i}];", f(r.start), f(r.end));
        }
        if a {
            let d = r.end - r.start;
            let fd = fade.min(d / 4.0);
            let _ = writeln!(
                g,
                "[0:a:0]atrim=start={}:end={},asetpts=PTS-STARTPTS,afade=t=in:st=0:d={},afade=t=out:st={}:d={}[a{i}];",
                f(r.start), f(r.end), f(fd), f((d - fd).max(0.0)), f(fd)
            );
        }
    }
    for i in 0..ranges.len() {
        if v { let _ = write!(g, "[v{i}]"); }
        if a { let _ = write!(g, "[a{i}]"); }
    }
    let _ = write!(g, "concat=n={}:v={}:a={}", ranges.len(), v as u8, a as u8);
    if v { g.push_str("[vc]"); }
    if a { g.push_str("[aout]"); }
    let mut size = None;
    if v {
        g.push_str(";\n[vc]");
        let (w, h) = (info.width.unwrap_or(1920), info.height.unwrap_or(1080));
        let (cw, ch, x, y) = output_size(w, h, aspect);
        if aspect != "source" {
            let _ = write!(g, "crop={cw}:{ch}:{x}:{y},");
        } else {
            let _ = write!(g, "scale=trunc(iw/2)*2:trunc(ih/2)*2,");
        }
        g.push_str("setsar=1,");
        if has_ass {
            // the .ass is copied next to the filter script; ffmpeg runs with that cwd (no path escaping)
            g.push_str("ass=captions.ass,");
        }
        g.push_str("format=yuv420p[vout]");
        size = Some((cw, ch));
    }
    (g, v, a, size)
}

fn work_dir() -> PathBuf {
    let d = std::env::temp_dir().join(format!("cutword-export-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&d);
    d
}

pub fn export(bins: &Bins, info: &MediaInfo, opts: &ExportOptions, on_progress: ProgressFn) -> Result<ExportResult, String> {
    let mut ranges: Vec<KeepRange> = opts
        .ranges
        .iter()
        .map(|r| KeepRange { start: r.start.max(0.0), end: r.end.min(info.duration.max(r.end)) })
        .map(|r| match info.fps.filter(|f| info.has_video && *f > 1.0 && *f < 241.0) {
            // snap cuts to the frame grid so every video segment is exactly as long as its audio
            // segment (otherwise each join adds up to a frame of A/V drift)
            Some(fps) => KeepRange { start: (r.start * fps).round() / fps, end: (r.end * fps).round() / fps },
            None => r,
        })
        .filter(|r| r.end - r.start > 0.02)
        .collect();
    if ranges.is_empty() {
        return Err("Nothing to export: every word is deleted.".into());
    }
    ranges.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap());
    let total: f64 = ranges.iter().map(|r| r.end - r.start).sum();

    let dir = work_dir();
    let has_ass = match &opts.ass_path {
        Some(p) if !p.is_empty() => {
            std::fs::copy(p, dir.join("captions.ass")).map_err(|e| format!("copy captions: {e}"))?;
            true
        }
        _ => false,
    };
    let (graph, v, a, size) = build_filter(info, &ranges, &opts.aspect, has_ass && info.has_video);
    let script = dir.join("filter.txt");
    std::fs::write(&script, &graph).map_err(|e| e.to_string())?;

    let input = absolute(&opts.input);
    let output = absolute(&opts.output);
    let encoders: Vec<&str> = if v {
        if opts.prefer_nvenc { vec!["h264_nvenc", "libx264"] } else { vec!["libx264"] }
    } else {
        vec!["none"]
    };
    let mut last_err = String::new();
    for enc in encoders {
        let mut args: Vec<String> = vec!["-i".into(), input.clone(), "-/filter_complex".into(), "filter.txt".into()];
        if v {
            args.extend(["-map".into(), "[vout]".into()]);
            match enc {
                "h264_nvenc" => args.extend(
                    ["-c:v", "h264_nvenc", "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", "21", "-b:v", "0", "-profile:v", "high"]
                        .map(String::from),
                ),
                _ => args.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-profile:v", "high"].map(String::from)),
            }
        }
        if a {
            args.extend(["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"].map(String::from));
        }
        args.extend(["-movflags", "+faststart", "-map_metadata", "-1"].map(String::from));
        args.push(output.clone());
        on_progress(Progress::new("export", 0.0, if enc == "h264_nvenc" { "Encoding (NVENC)" } else { "Encoding" }));
        let cb = |p: f64| on_progress(Progress::new("export", p, "Encoding"));
        match run_ffmpeg(bins, &args, Some(&dir), total, &cb) {
            Ok(()) => {
                let _ = std::fs::remove_dir_all(&dir);
                on_progress(Progress::new("export", 1.0, "Export finished"));
                return Ok(ExportResult {
                    output,
                    encoder: enc.to_string(),
                    duration: total,
                    width: size.map(|s| s.0),
                    height: size.map(|s| s.1),
                });
            }
            Err(e) => last_err = e,
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    Err(last_err)
}

fn absolute(p: &str) -> String {
    let path = Path::new(p);
    if path.is_absolute() {
        p.to_string()
    } else {
        std::env::current_dir().map(|d| d.join(path).to_string_lossy().into_owned()).unwrap_or_else(|_| p.to_string())
    }
}
