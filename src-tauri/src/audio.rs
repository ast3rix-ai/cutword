//! Minimal wav reader + energy analysis used to tighten word boundaries and to draw waveform peaks.

use std::path::Path;

pub struct Pcm {
    pub samples: Vec<f32>,
    pub rate: u32,
}

/// Reads a mono 16-bit PCM wav (as produced by `media::extract_wav`).
pub fn read_wav(path: &Path) -> Result<Pcm, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read wav: {e}"))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a RIFF/WAVE file".into());
    }
    let mut pos = 12;
    let mut rate = 16000u32;
    let mut channels = 1u16;
    let mut bits = 16u16;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let body = pos + 8;
        if id == b"fmt " && body + 16 <= bytes.len() {
            channels = u16::from_le_bytes([bytes[body + 2], bytes[body + 3]]);
            rate = u32::from_le_bytes(bytes[body + 4..body + 8].try_into().unwrap());
            bits = u16::from_le_bytes([bytes[body + 14], bytes[body + 15]]);
        } else if id == b"data" {
            if bits != 16 {
                return Err(format!("expected 16-bit PCM, got {bits}"));
            }
            let end = (body + size).min(bytes.len());
            let ch = channels.max(1) as usize;
            let samples = bytes[body..end]
                .chunks_exact(2 * ch)
                .map(|f| i16::from_le_bytes([f[0], f[1]]) as f32 / 32768.0)
                .collect();
            return Ok(Pcm { samples, rate });
        }
        pos = body + size + (size & 1);
    }
    Err("wav has no data chunk".into())
}

pub const HOP: f64 = 0.01; // 10 ms frames

/// RMS level per 10 ms frame in dBFS.
pub fn frame_db(pcm: &Pcm) -> Vec<f32> {
    let hop = ((pcm.rate as f64) * HOP) as usize;
    pcm.samples
        .chunks(hop.max(1))
        .map(|c| {
            let e = c.iter().map(|s| s * s).sum::<f32>() / c.len() as f32;
            10.0 * (e.max(1e-10)).log10()
        })
        .collect()
}

/// Adaptive speech threshold: between the noise floor (10th pct) and speech level (90th pct).
pub fn speech_threshold(db: &[f32]) -> f32 {
    if db.is_empty() {
        return -50.0;
    }
    let mut s = db.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let floor = s[s.len() / 10];
    let speech = s[(s.len() * 9) / 10];
    (floor + 0.18 * (speech - floor)).max(floor + 6.0).min(speech - 3.0).max(-60.0)
}

/// Normalised peak envelope (0..1) with `buckets` points for drawing a waveform.
pub fn peaks(pcm: &Pcm, buckets: usize) -> Vec<f32> {
    if pcm.samples.is_empty() || buckets == 0 {
        return vec![];
    }
    let per = (pcm.samples.len() as f64 / buckets as f64).max(1.0);
    let mut out = Vec::with_capacity(buckets);
    for b in 0..buckets {
        let a = (b as f64 * per) as usize;
        let e = (((b + 1) as f64 * per) as usize).min(pcm.samples.len());
        if a >= e {
            out.push(0.0);
            continue;
        }
        out.push(pcm.samples[a..e].iter().fold(0f32, |m, s| m.max(s.abs())));
    }
    let max = out.iter().cloned().fold(0f32, f32::max).max(1e-6);
    out.iter().map(|v| v / max).collect()
}
