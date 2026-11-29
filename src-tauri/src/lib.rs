//! Cutword desktop backend: Tauri commands over the media pipeline.

pub mod audio;
pub mod bins;
pub mod edit;
pub mod export;
pub mod gpu;
pub mod media;
pub mod model;
pub mod models;
pub mod pipeline;
pub mod sha256;
pub mod whisper;

use model::{Progress, Transcript};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

const PROGRESS_EVENT: &str = "cutword://progress";

fn bins(app: &AppHandle) -> bins::Bins {
    let pack = gpu::pack_dir(&local_data_dir(app));
    bins::resolve_with(app.path().resource_dir().ok().as_deref(), Some(&pack))
}

/// Non-roaming data (%LOCALAPPDATA%pp.cutword.desktop on Windows): home of the large GPU pack.
fn local_data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_local_data_dir().unwrap_or_else(|_| models::default_local_data_dir())
}

fn data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| models::default_data_dir())
}

fn models_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("models")
}

fn cache_dir(app: &AppHandle) -> PathBuf {
    app.path().app_cache_dir().unwrap_or_else(|_| std::env::temp_dir().join("cutword")).join("audio")
}

fn emitter(app: &AppHandle) -> impl Fn(Progress) + Send + Sync {
    let app = app.clone();
    move |p: Progress| {
        let _ = app.emit(PROGRESS_EVENT, p);
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn probe_media(app: AppHandle, path: String) -> Result<media::MediaInfo, String> {
    let b = bins(&app);
    blocking(move || media::probe(&b, &path)).await
}

#[tauri::command]
fn list_models(app: AppHandle) -> Vec<models::ModelStatus> {
    models::list(&models_dir(&app))
}

#[tauri::command]
async fn download_model(app: AppHandle, id: String) -> Result<String, String> {
    let dir = models_dir(&app);
    let emit = emitter(&app);
    blocking(move || models::ensure(&dir, &id, &emit).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn transcribe(
    app: AppHandle,
    path: String,
    model: Option<String>,
    language: Option<String>,
    silence_threshold: Option<f64>,
) -> Result<Transcript, String> {
    let b = bins(&app);
    let mdir = models_dir(&app);
    let cdir = cache_dir(&app);
    let emit = emitter(&app);
    blocking(move || {
        let model = model.unwrap_or_else(|| "base.en".into());
        let language = language.unwrap_or_else(|| if model.ends_with(".en") { "en".into() } else { "auto".into() });
        let req = pipeline::TranscribeRequest {
            path: &path,
            model: &model,
            language: &language,
            silence_threshold: silence_threshold.unwrap_or(0.5),
            models_dir: &mdir,
            cache_dir: &cdir,
        };
        pipeline::transcribe_file(&b, &req, &emit)
    })
    .await
}

/// "Back" on the progress screen: kill the running whisper-cli (and skip its CPU fallback).
#[tauri::command]
fn cancel_transcription() -> bool {
    whisper::cancel()
}

#[tauri::command]
async fn waveform_peaks(app: AppHandle, path: String, buckets: Option<usize>) -> Result<Vec<f32>, String> {
    let b = bins(&app);
    let cdir = cache_dir(&app);
    blocking(move || pipeline::peaks(&b, &cdir, &path, buckets.unwrap_or(2000))).await
}

#[tauri::command]
async fn export_video(app: AppHandle, options: export::ExportOptions) -> Result<export::ExportResult, String> {
    let b = bins(&app);
    let emit = emitter(&app);
    blocking(move || {
        let info = media::probe(&b, &options.input)?;
        export::export(&b, &info, &options, &emit)
    })
    .await
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    if let Some(parent) = std::path::Path::new(&path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, contents).map_err(|e| format!("Could not write {path}: {e}"))
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Could not read {path}: {e}"))
}

/// A writable scratch path (e.g. for the captions .ass handed to export).
#[tauri::command]
fn scratch_path(app: AppHandle, name: String) -> Result<String, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("scratch");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = name.chars().map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' }).collect();
    Ok(dir.join(safe).to_string_lossy().into_owned())
}

#[tauri::command]
fn binaries_status(app: AppHandle) -> bins::Bins {
    bins(&app)
}

/// NVIDIA detection + whether the optional CUDA whisper pack is installed.
#[tauri::command]
async fn gpu_status(app: AppHandle) -> Result<gpu::GpuStatus, String> {
    let dir = local_data_dir(&app);
    blocking(move || Ok(gpu::status(&dir))).await
}

/// Download, verify and unpack the CUDA whisper pack; progress streams on stage "gpu".
#[tauri::command]
async fn install_gpu_pack(app: AppHandle) -> Result<String, String> {
    let dir = local_data_dir(&app);
    let emit = emitter(&app);
    blocking(move || gpu::install(&dir, &emit).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
fn cancel_gpu_pack() {
    gpu::cancel()
}

#[tauri::command]
async fn remove_gpu_pack(app: AppHandle) -> Result<(), String> {
    let dir = local_data_dir(&app);
    blocking(move || gpu::remove(&dir)).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // CUTWORD_SELFTEST=1: print how the real app process resolves models and sidecars, then
            // exit without ever showing the window (headless check of the Tauri path wiring).
            if std::env::var("CUTWORD_SELFTEST").is_ok() {
                let h = app.handle();
                let report = serde_json::json!({
                    "modelsDir": models_dir(h),
                    "models": models::list(&models_dir(h)),
                    "bins": bins(h),
                    "gpu": gpu::status(&local_data_dir(h)),
                    "resourceDir": h.path().resource_dir().ok(),
                    "cacheDir": cache_dir(h),
                });
                println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
                std::process::exit(0);
            }
            // The window is created hidden (tauri.conf.json) so it never flashes white; show it now.
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            probe_media,
            list_models,
            download_model,
            transcribe,
            cancel_transcription,
            waveform_peaks,
            export_video,
            write_text_file,
            read_text_file,
            scratch_path,
            binaries_status,
            gpu_status,
            install_gpu_pack,
            cancel_gpu_pack,
            remove_gpu_pack
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cutword");
}
