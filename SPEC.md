# Cutword — spec v1

**One line:** Edit video by deleting words. A free, local, open-source alternative to Descript, with
Submagic-style animated captions. No account, no cloud, no subscription.

## Why
Descript (text-based editing) and Submagic/Captions (animated captions) are paid subscriptions. Open-source
options are command-line only (autocut, auto-editor), browser-only (rescript, ~1.1K stars) or stale
(audapolis). Nothing gives a polished desktop app that does both, fully offline.

## Stack (fixed)
- Desktop shell: **Tauri 2** (Rust) + **React 18 + TypeScript + Vite**. Windows first (RTX/CUDA and CPU), macOS second.
- Transcription: **whisper.cpp** `whisper-cli` as a Tauri sidecar binary, word-level timestamps
  (`-ojf` full JSON, `--split-on-word`, token timestamps). Models downloaded on first run into the app data
  dir (default `ggml-base.en` / `ggml-small`; user can pick `large-v3-turbo`). GPU build when available.
- Media: **FFmpeg** sidecar (cut, concat, burn captions through libass, thumbnails, waveform peaks).
- Setup script `scripts/fetch-binaries.(ps1|sh)` downloads ffmpeg + whisper-cli into `src-tauri/binaries/`
  with the Tauri target-triple suffix. Binaries are not committed.
- No paid API, no network except model/binary download.

## Shared data contract (src/types.ts — every module uses this, do not fork it)
```ts
export interface Word {
  id: string;          // stable, e.g. "w_000123"
  text: string;        // as spoken, with its punctuation
  start: number;       // seconds, media time
  end: number;         // seconds, media time
  confidence?: number; // 0..1
  deleted: boolean;    // struck out by the user or by auto-clean
  kind: 'word' | 'filler' | 'silence'; // silence = a gap token inserted for pauses >= threshold
  speaker?: string;
}
export interface Transcript { language: string; words: Word[]; mediaDuration: number; }
export interface KeepRange { start: number; end: number; }       // media time ranges kept in the export
export interface CaptionStyle { id: string; name: string; /* see src/captions/presets.ts */ }
export interface Project {
  version: 1; mediaPath: string; transcript: Transcript;
  captions: { enabled: boolean; styleId: string; wordsPerLine: number; position: 'bottom'|'middle'|'top' };
  export: { format: 'mp4'; aspect: 'source'|'9:16'|'1:1'|'16:9' };
}
```
`keepRanges(words, padding=0.05)` → merged `KeepRange[]` from non-deleted words; timeline maps media time ↔
output time through these ranges (captions on the exported video must use **output time**).

## v1 features
1. Drop a video/audio file → transcribe locally with progress → word-level transcript.
2. Transcript editor: select words and press Delete/Backspace to strike them (cut); click a struck word to
   restore; undo/redo; click a word to seek; current word highlights during playback.
3. Preview plays the edited result (skips deleted ranges in real time).
4. One-click clean-up: remove fillers (um, uh, erm, "you know" list per language), remove silences longer
   than N ms (slider), remove repeated words/retakes (consecutive duplicate phrases).
5. Captions: toggle on, choose one of ≥6 animated presets (word-by-word pop, karaoke highlight, bold
   uppercase, minimal lower-third, emoji-free clean, neon), words per line, position; live HTML preview over
   the player; burned into export via ASS + libass.
6. Export MP4 (H.264/AAC; NVENC when available), optional reframe 9:16/1:1 centre crop; export SRT/VTT;
   export the cut list as EDL/FCPXML is v1.1.
7. Save/open project (`.cutword.json`).

## Look
Dark, calm, expensive: near-black surfaces, one accent colour, strong typography, the transcript is the
hero (large readable text, struck words shown with a red strike and fade). Motion is subtle and fast.

## Repo layout
```
src/            React app (src/types.ts shared contract; src/captions/ captions engine)
src-tauri/      Rust: sidecar orchestration, commands: transcribe, export, probe, peaks
scripts/        fetch-binaries, release helpers
assets/         logo, README SVGs, demo media
docs/           landing page (GitHub Pages)
```

## Non-goals v1
Multitrack timeline, overdub/voice cloning, screen recording, cloud sync, accounts.
