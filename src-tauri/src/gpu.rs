//! Optional NVIDIA GPU pack: the official whisper.cpp CUDA build, downloaded on request.
//!
//! The installer ships only the small CPU build of whisper-cli. When an NVIDIA driver is present the
//! app offers this pack: the ggml-org/whisper.cpp release zip for the same pinned build the fetch script
//! uses, checked against the size and SHA-256 GitHub lists for the asset, then unpacked into
//! `<local app data>/gpu/whisper/`. `bins::resolve` puts that folder ahead of the bundled CPU build.
//!
//! The zip is self-contained apart from the NVIDIA driver: it carries cudart64_12, cublas64_12,
//! cublasLt64_12 and nvrtc next to whisper-cli. The only thing taken from the system is nvcuda.dll,
//! which the driver installs into System32.

use crate::model::{Progress, ProgressFn};
use crate::sha256::Sha256;
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// whisper.cpp release the pack is pinned to (same build as `src-tauri/binaries/whisper-cpu/.release`).
pub const RELEASE: &str = "b5907";
pub const ASSET: &str = "whisper-bin-win-cuda-12.4.0-x64.zip";
/// Size and digest as listed by the GitHub release API for the asset above.
pub const ASSET_SIZE: u64 = 735_571_214;
pub const ASSET_SHA256: &str = "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039";

pub const CANCELLED_MSG: &str = "GPU download cancelled.";

static CANCEL: AtomicBool = AtomicBool::new(false);
/// One install at a time (the UI can be left and re-entered while a download runs).
static RUNNING: AtomicBool = AtomicBool::new(false);

struct RunningGuard;
impl Drop for RunningGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

pub fn url() -> String {
    format!("https://github.com/ggml-org/whisper.cpp/releases/download/{RELEASE}/{ASSET}")
}

fn marker_text() -> String {
    format!("{RELEASE}/{ASSET}")
}

/// Root folder of the pack inside the app's local data dir.
pub fn root(local_data: &Path) -> PathBuf {
    local_data.join("gpu")
}

/// Folder holding whisper-cli.exe and its CUDA DLLs once installed.
pub fn pack_dir(local_data: &Path) -> PathBuf {
    root(local_data).join("whisper")
}

fn cli_path(local_data: &Path) -> PathBuf {
    pack_dir(local_data).join(if cfg!(windows) { "whisper-cli.exe" } else { "whisper-cli" })
}

/// True when a complete pack for the pinned release is in place.
pub fn installed(local_data: &Path) -> bool {
    let marker = pack_dir(local_data).join(".release");
    cli_path(local_data).is_file()
        && std::fs::read_to_string(marker).map(|s| s.trim() == marker_text()).unwrap_or(false)
}

/// Whether an NVIDIA driver is present: the CUDA driver DLL in System32, or a working nvidia-smi.
pub fn nvidia_present() -> bool {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return false;
    }
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    if Path::new(&sys).join("System32").join("nvcuda.dll").is_file() {
        return true;
    }
    crate::bins::command(Path::new("nvidia-smi")).arg("-L").output().map(|o| o.status.success()).unwrap_or(false)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GpuStatus {
    /// The pack exists for this platform (Windows x64).
    pub supported: bool,
    /// An NVIDIA driver was detected.
    pub nvidia: bool,
    pub installed: bool,
    /// An install is running right now.
    pub downloading: bool,
    /// Download size in MB (decimal, as shown to the user).
    pub download_mb: u32,
    pub release: String,
    pub dir: String,
}

pub fn status(local_data: &Path) -> GpuStatus {
    GpuStatus {
        supported: cfg!(all(windows, target_arch = "x86_64")),
        nvidia: nvidia_present(),
        installed: installed(local_data),
        downloading: RUNNING.load(Ordering::SeqCst),
        download_mb: (ASSET_SIZE / 1_000_000) as u32,
        release: RELEASE.into(),
        dir: pack_dir(local_data).to_string_lossy().into_owned(),
    }
}

/// Ask a running `install` to stop; it cleans up after itself.
pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

fn cancelled() -> bool {
    CANCEL.load(Ordering::SeqCst)
}

/// Removes the installed pack (and any leftovers of an interrupted install).
pub fn remove(local_data: &Path) -> Result<(), String> {
    let r = root(local_data);
    if r.exists() {
        std::fs::remove_dir_all(&r).map_err(|e| format!("Could not remove {}: {e}", r.display()))?;
    }
    Ok(())
}

/// Download, verify and unpack the GPU pack. Any failure or cancel leaves no partial pack behind,
/// so transcription keeps using the bundled CPU build.
pub fn install(local_data: &Path, on_progress: ProgressFn) -> Result<PathBuf, String> {
    install_from(local_data, &url(), ASSET_SIZE, ASSET_SHA256, on_progress)
}

/// `install` with the source spelled out (tests point it at a local file:// zip).
pub fn install_from(local_data: &Path, src: &str, size: u64, sha256: &str, on_progress: ProgressFn) -> Result<PathBuf, String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("The GPU build is already downloading.".into());
    }
    let _guard = RunningGuard;
    CANCEL.store(false, Ordering::SeqCst);
    if installed(local_data) {
        on_progress(Progress::new("gpu", 1.0, "GPU acceleration ready"));
        return Ok(cli_path(local_data));
    }
    let r = root(local_data);
    std::fs::create_dir_all(&r).map_err(|e| e.to_string())?;
    let zip = r.join("download.zip.part");
    let staging = r.join("unpack.tmp");
    let result = (|| {
        download(src, &zip, size, sha256, on_progress)?;
        if cancelled() {
            return Err(CANCELLED_MSG.to_string());
        }
        on_progress(Progress::new("gpu", -1.0, "Unpacking the GPU build"));
        unpack(&zip, &staging, &pack_dir(local_data))
    })();
    let _ = std::fs::remove_file(&zip);
    let _ = std::fs::remove_dir_all(&staging);
    match result {
        Ok(()) => {
            on_progress(Progress::new("gpu", 1.0, "GPU acceleration ready"));
            Ok(cli_path(local_data))
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(pack_dir(local_data));
            Err(e)
        }
    }
}

fn open_source(src: &str) -> Result<(Box<dyn Read>, Option<u64>), String> {
    if let Some(p) = src.strip_prefix("file://") {
        let f = std::fs::File::open(p).map_err(|e| format!("open {p}: {e}"))?;
        let len = f.metadata().ok().map(|m| m.len());
        return Ok((Box::new(f), len));
    }
    let client = reqwest::blocking::Client::builder()
        .user_agent("cutword-desktop")
        .timeout(None)
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(src).send().map_err(|e| format!("GPU pack download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GPU pack download failed: HTTP {}", resp.status()));
    }
    let len = resp.content_length();
    Ok((Box::new(resp), len))
}

fn download(src: &str, dest: &Path, size: u64, sha256: &str, on_progress: ProgressFn) -> Result<(), String> {
    on_progress(Progress::new("gpu", 0.0, "Downloading the GPU build"));
    let (mut body, len) = open_source(src)?;
    if let Some(l) = len {
        if l != size {
            return Err(format!("GPU pack has an unexpected size ({l} bytes, expected {size})."));
        }
    }
    let mut file = std::fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    let mut done: u64 = 0;
    let mut last = -1.0f64;
    loop {
        if cancelled() {
            return Err(CANCELLED_MSG.into());
        }
        let n = body.read(&mut buf).map_err(|e| format!("GPU pack download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        hasher.update(&buf[..n]);
        done += n as u64;
        if done > size {
            return Err("GPU pack is larger than expected.".into());
        }
        let p = done as f64 / size as f64;
        if p - last >= 0.005 {
            last = p;
            on_progress(Progress::new(
                "gpu",
                p,
                format!("Downloading the GPU build - {} / {} MB", done / 1_000_000, size / 1_000_000),
            ));
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    if done != size {
        return Err(format!("GPU pack download incomplete ({done} of {size} bytes)."));
    }
    let got = hasher.hex();
    if !got.eq_ignore_ascii_case(sha256) {
        return Err(format!("GPU pack checksum mismatch (got {got})."));
    }
    Ok(())
}

/// Extract with the bsdtar that ships in Windows 10 1803+ (`System32\tar.exe` reads zip), then keep
/// whisper-cli and every DLL beside it, like scripts/fetch-binaries.ps1 does.
fn unpack(zip: &Path, staging: &Path, dest: &Path) -> Result<(), String> {
    let _ = std::fs::remove_dir_all(staging);
    std::fs::create_dir_all(staging).map_err(|e| e.to_string())?;
    let out = crate::bins::command(&system_tar())
        .arg("-xf")
        .arg(zip)
        .arg("-C")
        .arg(staging)
        .output()
        .map_err(|e| format!("Could not run tar to unpack the GPU build: {e}"))?;
    if !out.status.success() {
        return Err(format!("Unpacking the GPU build failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    if cancelled() {
        return Err(CANCELLED_MSG.into());
    }
    let cli_name = if cfg!(windows) { "whisper-cli.exe" } else { "whisper-cli" };
    let cli = find_file(staging, cli_name).ok_or_else(|| format!("{cli_name} not found in the GPU build"))?;
    let src_dir = cli.parent().unwrap_or(staging).to_path_buf();
    let new_dir = dest.with_extension("new");
    let _ = std::fs::remove_dir_all(&new_dir);
    std::fs::create_dir_all(&new_dir).map_err(|e| e.to_string())?;
    std::fs::rename(&cli, new_dir.join(cli_name)).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(&src_dir).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if p.extension().map(|x| x.eq_ignore_ascii_case("dll")).unwrap_or(false) {
            if let Some(name) = p.file_name() {
                std::fs::rename(&p, new_dir.join(name)).map_err(|e| e.to_string())?;
            }
        }
    }
    std::fs::write(new_dir.join(".release"), marker_text()).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(dest);
    std::fs::rename(&new_dir, dest).map_err(|e| e.to_string())?;
    Ok(())
}

/// Windows' own bsdtar (reads and writes zip); a GNU tar earlier on PATH (Git Bash) cannot.
fn system_tar() -> PathBuf {
    if cfg!(windows) {
        let sys = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let t = Path::new(&sys).join("System32").join("tar.exe");
        if t.is_file() {
            return t;
        }
    }
    PathBuf::from("tar")
}

fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).ok()?.flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if p.file_name().map(|n| n.eq_ignore_ascii_case(name)).unwrap_or(false) {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("cutword-gpu-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn noop(_: Progress) {}

    /// install_from allows one run per process, so these tests take turns.
    static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());

    /// Builds a zip shaped like the release asset (files under Release/) with the system tar.
    fn fake_zip(dir: &Path) -> (PathBuf, u64, String) {
        let src = dir.join("src").join("Release");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("whisper-cli.exe"), b"cli").unwrap();
        std::fs::write(src.join("ggml-cuda.dll"), b"dll").unwrap();
        std::fs::write(src.join("whisper-bench.exe"), b"other").unwrap();
        let zip = dir.join("pack.zip");
        let st = crate::bins::command(&system_tar())
            .current_dir(dir.join("src"))
            .args(["-a", "-cf"])
            .arg(&zip)
            .arg("Release")
            .status()
            .unwrap();
        assert!(st.success());
        let bytes = std::fs::read(&zip).unwrap();
        let mut h = Sha256::new();
        h.update(&bytes);
        (zip, bytes.len() as u64, h.hex())
    }

    #[test]
    fn installs_verified_zip_and_is_found_first() {
        let _s = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let d = tmp("ok");
        let (zip, size, sha) = fake_zip(&d);
        let data = d.join("data");
        let cli = install_from(&data, &format!("file://{}", zip.display()), size, &sha, &noop).unwrap();
        assert!(cli.is_file());
        assert!(pack_dir(&data).join("ggml-cuda.dll").is_file());
        assert!(!pack_dir(&data).join("whisper-bench.exe").exists());
        assert!(installed(&data));
        assert!(!root(&data).join("download.zip.part").exists());
        let b = crate::bins::resolve_with(None, Some(&pack_dir(&data)));
        assert_eq!(b.whisper[0], cli);
        remove(&data).unwrap();
        assert!(!installed(&data));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn bad_checksum_leaves_nothing_behind() {
        let _s = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let d = tmp("bad");
        let (zip, size, _) = fake_zip(&d);
        let data = d.join("data");
        let err = install_from(&data, &format!("file://{}", zip.display()), size, &"0".repeat(64), &noop).unwrap_err();
        assert!(err.contains("checksum"), "{err}");
        assert!(!installed(&data));
        assert!(!pack_dir(&data).exists());
        assert!(!root(&data).join("download.zip.part").exists());
        let err = install_from(&data, &format!("file://{}", zip.display()), size + 1, "x", &noop).unwrap_err();
        assert!(err.contains("size"), "{err}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
