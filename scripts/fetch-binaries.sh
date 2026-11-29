#!/usr/bin/env bash
# Fetch the sidecar binaries Cutword needs into src-tauri/binaries/ (macOS and Linux).
#
#   ffmpeg / ffprobe  -> binaries/ffmpeg-<triple>, binaries/ffprobe-<triple>   (Tauri externalBin names)
#   whisper-cli       -> binaries/whisper/whisper-cli                         (built from the official
#                        ggml-org/whisper.cpp release source; Metal on Apple Silicon)
#
# Sources: macOS copies the Homebrew ffmpeg (brew install ffmpeg; includes libass) since there is no
# official static macOS build; Linux uses BtbN's GitHub release builds. whisper.cpp publishes no
# prebuilt macOS CLI, so it is built from the official release source with cmake.
# Unverified on macOS/Linux so far (written and tested on Windows only).
#
# Usage: bash scripts/fetch-binaries.sh [--force]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$ROOT/src-tauri/binaries"
FORCE="${1:-}"
mkdir -p "$BIN"
TRIPLE="$(rustc -vV | sed -n 's/^host: //p')"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "target triple: $TRIPLE"

# ---------------------------------------------------------------- ffmpeg
if [[ "$FORCE" == "--force" || ! -x "$BIN/ffmpeg-$TRIPLE" ]]; then
  case "$(uname -s)" in
    Darwin)
      if command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null; then
        echo "[ffmpeg] copying system ffmpeg ($(command -v ffmpeg)); it must include libass (brew's does)"
        cp "$(command -v ffmpeg)" "$BIN/ffmpeg-$TRIPLE"
        cp "$(command -v ffprobe)" "$BIN/ffprobe-$TRIPLE"
      else
        echo "[ffmpeg] not found. Install it first: brew install ffmpeg   (then re-run this script)" >&2
        exit 1
      fi
      ;;
    Linux)
      arch="$(uname -m)"; [[ "$arch" == "x86_64" ]] && a=linux64 || a=linuxarm64
      url="https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-${a}-gpl.tar.xz"
      echo "[ffmpeg] $url"
      curl -L --fail -o "$TMP/ff.tar.xz" "$url"
      tar -xJf "$TMP/ff.tar.xz" -C "$TMP"
      cp "$TMP"/ffmpeg-*/bin/ffmpeg "$BIN/ffmpeg-$TRIPLE"
      cp "$TMP"/ffmpeg-*/bin/ffprobe "$BIN/ffprobe-$TRIPLE"
      ;;
  esac
  chmod +x "$BIN/ffmpeg-$TRIPLE" "$BIN/ffprobe-$TRIPLE"
else
  echo "[ffmpeg] present, skipping (use --force to refresh)"
fi

# ---------------------------------------------------------------- whisper.cpp (build from release source)
if [[ "$FORCE" == "--force" || ! -x "$BIN/whisper/whisper-cli" ]]; then
  command -v cmake >/dev/null || { echo "cmake is required (brew install cmake)" >&2; exit 1; }
  tag="$(curl -s https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)"
  [[ -n "$tag" ]] || { echo "could not resolve the latest whisper.cpp release" >&2; exit 1; }
  echo "[whisper.cpp] building $tag from source"
  curl -L --fail -o "$TMP/w.tar.gz" "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/$tag.tar.gz"
  tar -xzf "$TMP/w.tar.gz" -C "$TMP"
  src="$(find "$TMP" -maxdepth 1 -type d -name 'whisper.cpp-*' | head -1)"
  # static libs so the CLI is self-contained; Metal is on by default on Apple Silicon
  cmake -S "$src" -B "$src/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DGGML_METAL_EMBED_LIBRARY=ON
  cmake --build "$src/build" --config Release -j --target whisper-cli
  mkdir -p "$BIN/whisper"
  cp "$src/build/bin/whisper-cli" "$BIN/whisper/whisper-cli"
  echo "$tag/source" > "$BIN/whisper/.release"
  # tauri.conf.json bundles both folders; the Metal build already falls back to CPU by itself
  rm -rf "$BIN/whisper-cpu" && cp -R "$BIN/whisper" "$BIN/whisper-cpu"
else
  echo "[whisper.cpp] present, skipping (use --force to refresh)"
fi

echo "Done:"; ls -la "$BIN"
