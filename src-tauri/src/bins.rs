//! Locates the sidecar binaries (ffmpeg, ffprobe, whisper-cli).
//!
//! Search order for ffmpeg/ffprobe: env override (CUTWORD_FFMPEG / CUTWORD_FFPROBE), next to the running
//! executable (where Tauri places `externalBin` sidecars in dev and in bundles), the dev tree
//! `src-tauri/binaries/<name>-<triple>` (only when running from this source tree), then PATH.
//!
//! whisper-cli needs its DLLs beside it, so it ships as a folder. Candidates, in preference order:
//! env override CUTWORD_WHISPER, the downloaded GPU pack (`gpu::pack_dir`, in the app's local data),
//! a `whisper/` GPU build (dev tree; not bundled in the installer), then the bundled `whisper-cpu/`.
//! Folders are looked up in the resource dir, next to the exe, and in the dev tree.

use std::path::{Path, PathBuf};
use std::process::Command;

const TRIPLE: &str = env!("CUTWORD_TARGET_TRIPLE");
const DEV_BINARIES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/binaries");

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bins {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    /// Candidates in preference order (GPU build first, CPU fallback after).
    pub whisper: Vec<PathBuf>,
}

fn exe(name: &str) -> String {
    if cfg!(windows) { format!("{name}.exe") } else { name.to_string() }
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf))
}

fn find_tool(name: &str, env_key: &str) -> PathBuf {
    if let Ok(p) = std::env::var(env_key) {
        if Path::new(&p).is_file() {
            return PathBuf::from(p);
        }
    }
    let mut candidates = Vec::new();
    if let Some(d) = exe_dir() {
        candidates.push(d.join(exe(name)));
        candidates.push(d.join(exe(&format!("{name}-{TRIPLE}"))));
    }
    if let Some(dev) = dev_binaries() {
        candidates.push(dev.join(exe(&format!("{name}-{TRIPLE}"))));
    }
    for c in candidates {
        if c.is_file() {
            return c;
        }
    }
    PathBuf::from(exe(name)) // fall back to PATH
}

/// The compile-time `src-tauri/binaries` only counts when this exe runs from the source tree
/// (`cargo run`, `tauri dev`, tests). An installed copy must never pick up a developer's folders.
fn dev_binaries() -> Option<PathBuf> {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let exe = std::env::current_exe().ok()?;
    let inside = exe.starts_with(manifest)
        || std::env::var_os("CARGO_TARGET_DIR").map(|t| exe.starts_with(PathBuf::from(t))).unwrap_or(false);
    inside.then(|| PathBuf::from(DEV_BINARIES))
}

/// Locate the binaries without a downloaded GPU pack (see `resolve_with`).
pub fn resolve(resource_dir: Option<&Path>) -> Bins {
    resolve_with(resource_dir, None)
}

/// `gpu_pack`: folder of the downloaded CUDA whisper build (`gpu::pack_dir`); used first when complete.
pub fn resolve_with(resource_dir: Option<&Path>, gpu_pack: Option<&Path>) -> Bins {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(r) = resource_dir {
        roots.push(r.to_path_buf());
        roots.push(r.join("binaries"));
    }
    if let Some(d) = exe_dir() {
        roots.push(d.clone());
    }
    roots.extend(dev_binaries());

    let mut whisper = Vec::new();
    if let Ok(p) = std::env::var("CUTWORD_WHISPER") {
        if Path::new(&p).is_file() {
            whisper.push(PathBuf::from(p));
        }
    }
    if let Some(pack) = gpu_pack {
        let c = pack.join(exe("whisper-cli"));
        if c.is_file() && pack.join(".release").is_file() && !whisper.contains(&c) {
            whisper.push(c);
        }
    }
    for sub in ["whisper", "whisper-cpu"] {
        for root in &roots {
            let c = root.join(sub).join(exe("whisper-cli"));
            if c.is_file() && !whisper.contains(&c) {
                whisper.push(c);
                break;
            }
        }
    }
    if whisper.is_empty() {
        whisper.push(PathBuf::from(exe("whisper-cli")));
    }

    Bins {
        ffmpeg: find_tool("ffmpeg", "CUTWORD_FFMPEG"),
        ffprobe: find_tool("ffprobe", "CUTWORD_FFPROBE"),
        whisper,
    }
}

/// A `Command` that never flashes a console window on Windows.
pub fn command(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}
