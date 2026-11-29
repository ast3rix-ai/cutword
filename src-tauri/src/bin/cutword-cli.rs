//! Headless entry point over the same pipeline the app uses.
//!
//!   cutword-cli bins                 (which ffmpeg / ffprobe / whisper-cli builds are used, in order)
//!   cutword-cli gpu status|install|remove [--cancel-after-mb N]
//!                                    (optional CUDA whisper pack in the local data dir;
//!                                     CUTWORD_LOCAL_DATA_DIR overrides that dir)
//!   cutword-cli probe <media>
//!   cutword-cli transcribe <media> [--model base.en] [--lang en] [--silence 0.5] [--out transcript.json]
//!   cutword-cli export <media> <transcript.json> <out.mp4> [--delete-fillers] [--delete-silences]
//!                     [--delete-words w1,w2] [--aspect 9:16] [--ass captions.ass] [--cpu]

use std::path::PathBuf;
use cutword_lib::{bins, edit, export, gpu, media, model::{Progress, Transcript, WordKind}, models, pipeline, whisper};

fn arg(args: &[String], key: &str) -> Option<String> {
    args.iter().position(|a| a == key).and_then(|i| args.get(i + 1).cloned())
}

fn flag(args: &[String], key: &str) -> bool {
    args.iter().any(|a| a == key)
}

fn progress(p: Progress) {
    if p.progress >= 0.0 {
        eprintln!("[{}] {:>5.1}% {}", p.stage, p.progress * 100.0, p.message);
    } else {
        eprintln!("[{}] {}", p.stage, p.message);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let local = models::default_local_data_dir();
    let b = bins::resolve_with(None, Some(&gpu::pack_dir(&local)));
    let res = match args.first().map(String::as_str) {
        Some("probe") => media::probe(&b, &args[1]).map(|i| serde_json::to_string_pretty(&i).unwrap()),
        Some("bins") => Ok(serde_json::to_string_pretty(&b).unwrap()),
        Some("gpu") => match args.get(1).map(String::as_str) {
            Some("status") => Ok(serde_json::to_string_pretty(&gpu::status(&local)).unwrap()),
            Some("remove") => gpu::remove(&local).map(|_| format!("removed {}", gpu::root(&local).display())),
            Some("install") => {
                // --cancel-after-mb N: exercise the cancel path once N MB have arrived.
                let stop_at: Option<f64> = arg(&args, "--cancel-after-mb").and_then(|s| s.parse().ok());
                let report = move |p: Progress| {
                    if let Some(mb) = stop_at {
                        if p.progress >= 0.0 && p.progress * gpu::ASSET_SIZE as f64 / 1e6 >= mb {
                            gpu::cancel();
                        }
                    }
                    progress(p)
                };
                let t0 = std::time::Instant::now();
                gpu::install(&local, &report).map(|p| format!("installed {} in {:.1}s", p.display(), t0.elapsed().as_secs_f64()))
            }
            _ => Err("usage: cutword-cli gpu <status|install|remove>".into()),
        },
        Some("models") => Ok(serde_json::to_string_pretty(&models::list(&models::default_data_dir().join("models"))).unwrap()),
        Some("transcribe") => {
            let data = models::default_data_dir();
            let model = arg(&args, "--model").unwrap_or_else(|| "base.en".into());
            let lang = arg(&args, "--lang").unwrap_or_else(|| if model.ends_with(".en") { "en".into() } else { "auto".into() });
            let req = pipeline::TranscribeRequest {
                path: &args[1],
                model: &model,
                language: &lang,
                silence_threshold: arg(&args, "--silence").and_then(|s| s.parse().ok()).unwrap_or(0.5),
                models_dir: &data.join("models"),
                cache_dir: &std::env::temp_dir().join("cutword-cli"),
            };
            let t0 = std::time::Instant::now();
            pipeline::transcribe_file(&b, &req, &progress).map(|t| {
                eprintln!("transcribed in {:.1}s", t0.elapsed().as_secs_f64());
                let json = serde_json::to_string_pretty(&t).unwrap();
                if let Some(out) = arg(&args, "--out") {
                    std::fs::write(&out, &json).unwrap();
                }
                let mut table = String::new();
                for w in &t.words {
                    let k = match w.kind { WordKind::Word => "", WordKind::Filler => " [filler]", WordKind::Silence => " [silence]" };
                    table.push_str(&format!("{:>7.3} {:>7.3}  {}{}\n", w.start, w.end, w.text, k));
                }
                table
            })
        }
        Some("export") => (|| {
            let input = &args[1];
            let t: Transcript = serde_json::from_str(&std::fs::read_to_string(&args[2]).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            let out = PathBuf::from(&args[3]);
            let mut words = t.words.clone();
            let del: Vec<String> = arg(&args, "--delete-words").map(|s| s.split(',').map(|x| x.to_lowercase()).collect()).unwrap_or_default();
            for w in words.iter_mut() {
                if (flag(&args, "--delete-fillers") && w.kind == WordKind::Filler)
                    || (flag(&args, "--delete-silences") && w.kind == WordKind::Silence)
                    || del.contains(&whisper::normalize(&w.text))
                {
                    w.deleted = true;
                }
            }
            let ranges = edit::keep_ranges(&words, 0.05, t.media_duration);
            eprintln!("keep {} ranges, {:.3}s of {:.3}s: {:?}", ranges.len(), edit::total(&ranges), t.media_duration, ranges.iter().map(|r| (r.start, r.end)).collect::<Vec<_>>());
            let info = media::probe(&b, input)?;
            let opts = export::ExportOptions {
                input: input.clone(),
                output: out.to_string_lossy().into_owned(),
                ranges,
                aspect: arg(&args, "--aspect").unwrap_or_else(|| "source".into()),
                ass_path: arg(&args, "--ass"),
                prefer_nvenc: !flag(&args, "--cpu"),
            };
            export::export(&b, &info, &opts, &progress).map(|r| serde_json::to_string_pretty(&r).unwrap())
        })(),
        _ => Err("usage: cutword-cli <probe|bins|gpu|transcribe|export> ...".into()),
    };
    match res {
        Ok(s) => println!("{s}"),
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
    }
}
