//! ffprobe / ffmpeg helpers: probing, audio extraction, and a progress-reporting ffmpeg runner.

use crate::bins::{command, Bins};
use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub duration: f64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub has_video: bool,
    pub has_audio: bool,
}

fn parse_rate(s: &str) -> Option<f64> {
    let mut it = s.split('/');
    let n: f64 = it.next()?.trim().parse().ok()?;
    let d: f64 = it.next().unwrap_or("1").trim().parse().ok()?;
    if d == 0.0 || n == 0.0 { None } else { Some(n / d) }
}

pub fn probe(bins: &Bins, path: &str) -> Result<MediaInfo, String> {
    if !Path::new(path).is_file() {
        return Err(format!("File not found: {path}"));
    }
    let out = command(&bins.ffprobe)
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path])
        .output()
        .map_err(|e| format!("Could not run ffprobe ({}): {e}", bins.ffprobe.display()))?;
    if !out.status.success() {
        return Err(format!("ffprobe failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let mut info = MediaInfo { path: path.to_string(), ..Default::default() };
    info.duration = v["format"]["duration"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0);
    if let Some(streams) = v["streams"].as_array() {
        for s in streams {
            match s["codec_type"].as_str() {
                Some("video") if !info.has_video => {
                    // skip cover art (attached pictures)
                    if s["disposition"]["attached_pic"].as_i64() == Some(1) {
                        continue;
                    }
                    info.has_video = true;
                    info.width = s["width"].as_u64().map(|x| x as u32);
                    info.height = s["height"].as_u64().map(|x| x as u32);
                    info.fps = s["avg_frame_rate"].as_str().and_then(parse_rate)
                        .or_else(|| s["r_frame_rate"].as_str().and_then(parse_rate));
                    // honour rotation metadata (phone footage): swap w/h for +-90
                    let rot = s["side_data_list"].as_array()
                        .and_then(|l| l.iter().find_map(|d| d["rotation"].as_i64()))
                        .or_else(|| s["tags"]["rotate"].as_str().and_then(|r| r.parse().ok()))
                        .unwrap_or(0);
                    if rot.abs() % 180 == 90 {
                        std::mem::swap(&mut info.width, &mut info.height);
                    }
                    if info.duration == 0.0 {
                        info.duration = s["duration"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0.0);
                    }
                }
                Some("audio") => info.has_audio = true,
                _ => {}
            }
        }
    }
    Ok(info)
}

/// Runs ffmpeg with `-progress pipe:1`, reporting 0..1 against `total_secs`. Returns stderr tail on failure.
pub fn run_ffmpeg(
    bins: &Bins,
    args: &[String],
    cwd: Option<&Path>,
    total_secs: f64,
    on_progress: &dyn Fn(f64),
) -> Result<(), String> {
    let mut cmd = command(&bins.ffmpeg);
    cmd.args(["-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", "-loglevel", "error"]);
    cmd.args(args);
    if let Some(d) = cwd {
        cmd.current_dir(d);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not run ffmpeg ({}): {e}", bins.ffmpeg.display()))?;

    let err_buf = Arc::new(Mutex::new(String::new()));
    let mut stderr = child.stderr.take().unwrap();
    let eb = err_buf.clone();
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        *eb.lock().unwrap() = s;
    });

    let stdout = child.stdout.take().unwrap();
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if let Some(v) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) {
            if let Ok(us) = v.trim().parse::<f64>() {
                if total_secs > 0.0 {
                    on_progress((us / 1_000_000.0 / total_secs).clamp(0.0, 1.0));
                }
            }
        } else if line.trim() == "progress=end" {
            on_progress(1.0);
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = err_thread.join();
    if status.success() {
        Ok(())
    } else {
        let e = err_buf.lock().unwrap().clone();
        let tail: Vec<&str> = e.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect();
        Err(format!("ffmpeg exited with {status}: {}", tail.join("\n")))
    }
}

/// Extracts a 16 kHz mono 16-bit PCM wav (the format whisper.cpp expects).
pub fn extract_wav(bins: &Bins, input: &str, out_wav: &Path, duration: f64, on_progress: &dyn Fn(f64)) -> Result<(), String> {
    let args: Vec<String> = vec![
        "-i".into(), input.into(), "-vn".into(), "-map".into(), "0:a:0".into(),
        "-ac".into(), "1".into(), "-ar".into(), "16000".into(), "-c:a".into(), "pcm_s16le".into(),
        out_wav.to_string_lossy().into_owned(),
    ];
    run_ffmpeg(bins, &args, None, duration, on_progress)
}
