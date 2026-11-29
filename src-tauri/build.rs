fn main() {
    // Expose the target triple so the binary locator can find `binaries/<name>-<triple>` sidecars.
    println!(
        "cargo:rustc-env=CUTWORD_TARGET_TRIPLE={}",
        std::env::var("TARGET").unwrap_or_default()
    );
    tauri_build::build()
}
