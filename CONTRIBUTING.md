# Contributing to Cutword

Thanks for helping. Cutword is a small, focused desktop app: edit talking video by deleting words, add good animated captions, and keep everything on the user's machine. Contributions that make that job faster, more reliable or nicer to use are welcome.

## Ground rules

- **Local only.** No telemetry, analytics, accounts or cloud calls. The only network use allowed is downloading Whisper models and the FFmpeg / whisper.cpp binaries during setup.
- **No paid APIs.** Everything must work for free, offline.
- **One shared data contract.** `src/types.ts` (`Word`, `Transcript`, `KeepRange`, `Project`, ...) is used by every module. Change it only together with `SPEC.md`, in its own pull request, and update every caller.
- **Captions use output time.** Captions burned into the export must be timed on the edited timeline (after cuts), not on the original media.
- **Stay in scope.** Check the Roadmap and the non-goals in `SPEC.md` before starting something large, and open an issue first so we can agree on the approach.

## Set up

You need Node.js 22, the Rust stable toolchain and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```bash
npm install
powershell -ExecutionPolicy Bypass -File scripts/fetch-binaries.ps1   # FFmpeg + whisper-cli into src-tauri/binaries/
npm run tauri dev
```

Binaries and models are never committed. Use `-CpuOnly` with the fetch script to skip the large CUDA download.

## Project layout

```
src/            React + TypeScript app (src/types.ts is the shared contract)
src/captions/   captions engine: presets, grouping, timing, ASS / SRT / VTT output
src-tauri/      Rust: sidecar orchestration and commands (transcribe, export, probe, peaks)
scripts/        binary fetch script and release helpers
assets/         logo, README artwork, demo media
docs/           landing page (GitHub Pages)
```

## Pull requests

1. Fork, create a branch from `main` and keep the change focused on one thing.
2. Run `npm run typecheck` and `npm run build`, and run the app once with a real clip.
3. For UI changes, add a before/after screenshot. For caption presets, add one exported frame.
4. Describe what changed and how you tested it. Link the issue it closes.

Good first contributions:

- **Filler-word lists** for your language (keep them short and conservative; a wrong cut is worse than a missed "um").
- **Caption presets** in `src/captions/presets.ts`, with a frame for the README gallery in `assets/captions/`.
- Bug reports with a short public test clip.

## README and landing-page artwork

The animated SVGs in `assets/` are generated, not hand-edited:

```bash
pip install fonttools
python assets/_build/build.py                         # writes assets/*.svg and mirrors them to docs/assets/
node assets/_build/render.mjs assets/_build/jobs-all.json   # renders check frames to assets/_renders/ (needs Chrome or Edge)
```

The generator measures text with Segoe UI and Arial metrics (Windows fonts) and fixes every word's width with `textLength`, so the artwork lines up on every OS. Change the copy or timing in `build.py`, rebuild, and look at the rendered frames before you open a pull request.

## Reporting security issues

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting on this repository instead.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
