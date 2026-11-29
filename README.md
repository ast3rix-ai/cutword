<!-- TODO(owner): replace OWNER with the GitHub account or org before launch (badges + links). -->

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg">
    <img src="assets/logo-light.svg" alt="Cutword" width="300">
  </picture>
</p>

<h3 align="center">Edit video by deleting words.</h3>

<p align="center">
  A free, local, open-source alternative to Descript, with animated captions.<br>
  Cut the words from the transcript and the video is cut with them. Runs offline, no account.
</p>

<p align="center">
  <a href="assets/demo.mp4"><img src="assets/demo.gif" alt="Cutword demo: a 30-second talking-head clip with ums and a retake; in the Cutword editor the retake is drag-selected and deleted, one click removes the ums and a long pause, and the 18-second result plays with Pop captions." width="100%"></a>
  <br><sub>The real app on a 30 s clip. <a href="assets/demo.mp4">Watch with sound (MP4)</a>.</sub>
</p>

<p align="center">
  <a href="../../releases/latest"><img src="assets/download-windows.svg" alt="Download Cutword for Windows" height="52"></a>
  &nbsp;
  <a href="../../releases/latest"><img src="assets/download-macos.svg" alt="Download Cutword for macOS" height="52"></a>
</p>

<p align="center">
  <a href="../../stargazers"><img src="https://img.shields.io/github/stars/ast3rix-ai/cutword?style=flat&color=FF5B3A&labelColor=111114" alt="GitHub stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-FF5B3A?style=flat&labelColor=111114" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runs-100%25%20offline-FF5B3A?style=flat&labelColor=111114" alt="Runs 100% offline">
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS-FF5B3A?style=flat&labelColor=111114" alt="Windows and macOS">
</p>

<!-- Prices read on descript.com/pricing and submagic.co/pricing on 29 Nov 2026 (lower figure billed yearly). -->
<p align="center"><sub>Descript’s paid plans start at $16–24 a month and Submagic’s at €12–19 a month. Cutword is free and runs on your machine.</sub></p>

---

## How it works

<p align="center">
  <img src="assets/hero.svg" alt="Cutword editing a talking-head video: a retake line is struck out of the transcript, one click removes the ums and a long pause, the timeline closes the gaps, and the edited cut plays with animated word-by-word captions." width="100%">
</p>

1. **Drop in a video or audio file.** Cutword transcribes it on your computer with [whisper.cpp](https://github.com/ggml-org/whisper.cpp), with a timestamp on every word.
2. **Delete words like text.** Select words and press <kbd>Delete</kbd>. They are struck out and that part of the video is gone. Click a struck word to bring it back. Undo and redo work as you expect.
3. **Add captions and export.** Pick an animated caption style, then export an MP4 with the captions burned in, plus SRT or VTT subtitles if you want them.

## Features

<p align="center">
  <img src="assets/features/cut.svg" width="49%" alt="Delete a word in the transcript and the matching piece of the timeline is cut out.">
  <img src="assets/features/cleanup.svg" width="49%" alt="One click strikes out ums, uhs and long pauses.">
</p>
<p align="center">
  <img src="assets/features/captions.svg" width="49%" alt="Animated caption presets: word pop, karaoke and neon shown on a vertical video.">
  <img src="assets/features/offline.svg" width="49%" alt="Transcription and export run locally on the GPU; zero bytes uploaded.">
</p>

- **Text-based editing.** Strike words to cut them, click a struck word to restore it, click any word to jump there. The current word lights up as the video plays.
- **Edited preview.** The player skips deleted parts in real time, so you hear the cut before you export it.
- **One-click clean-up.** Remove filler words (um, uh, erm, "you know", with a list per language), silences longer than a length you set with a slider, and repeated words or retakes.
- **Animated captions.** Word-by-word styles in the spirit of short-form caption apps. Choose a preset, words per line and position (top, middle, bottom), preview it live over the player, and burn it into the export through libass.
- **Export.** MP4 (H.264/AAC), hardware-encoded with NVENC when an NVIDIA GPU is available. Optional centre-crop reframe to 9:16, 1:1 or 16:9. SRT and VTT subtitles.
- **Projects.** Save and reopen your edit as a `.cutword.json` file. Your original media is never changed.
- **Fast on your hardware.** GPU transcription with CUDA on Windows, CPU everywhere else.

## Caption presets

<table>
  <tr>
    <td align="center"><img src="assets/captions/pop.png" alt="Pop caption preset" width="260"><br><b>Pop</b><br><sub>Word-by-word, the spoken word bounces up</sub></td>
    <td align="center"><img src="assets/captions/karaoke.png" alt="Karaoke caption preset" width="260"><br><b>Karaoke</b><br><sub>Whole line, words fill as they are spoken</sub></td>
    <td align="center"><img src="assets/captions/bold.png" alt="Bold Impact caption preset" width="260"><br><b>Bold Impact</b><br><sub>Big uppercase, thick outline, keyword colour</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/captions/minimal.png" alt="Minimal caption preset" width="260"><br><b>Minimal</b><br><sub>Small sentence case on a soft dark box</sub></td>
    <td align="center"><img src="assets/captions/neon.png" alt="Neon caption preset" width="260"><br><b>Neon</b><br><sub>Glowing lettering, the spoken word flares</sub></td>
    <td align="center"><img src="assets/captions/box.png" alt="Box Highlight caption preset" width="260"><br><b>Box Highlight</b><br><sub>The spoken word sits on a coloured box</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/captions/clean.png" alt="Clean caption preset" width="260"><br><b>Clean</b><br><sub>No emoji, sentence case, soft shadow</sub></td>
    <td></td>
    <td></td>
  </tr>
</table>

## Download

Grab the installer from [**Releases**](../../releases/latest). Windows builds ship first; macOS follows.

The Windows installer needs no admin rights and installs for your user only. It includes FFmpeg and the CPU build of whisper.cpp, so there is nothing else to set up.

On first run Cutword downloads a Whisper model into its app data folder (`base.en` by default; `small` or `large-v3-turbo` if you choose them). After that it works with no internet connection.

If you have an NVIDIA GPU, the start screen offers an optional download of the CUDA build of whisper.cpp (about 736 MB, the official release zip, checked against its SHA-256). It makes transcription much faster; if anything goes wrong Cutword keeps using the CPU.

## Build from source

You need **Node.js 22**, the **Rust** stable toolchain, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (on Windows: Microsoft C++ Build Tools and WebView2).

```bash
git clone https://github.com/ast3rix-ai/cutword.git
cd cutword
npm install

# Download FFmpeg and whisper-cli into src-tauri/binaries/ (not committed to git)
powershell -ExecutionPolicy Bypass -File scripts/fetch-binaries.ps1
#   add -CpuOnly to skip the large CUDA build of whisper.cpp

npm run tauri dev
```

`npm run tauri build` produces the Windows installer in `src-tauri/target/release/bundle/nsis/`. It bundles FFmpeg and the CPU whisper build only; the CUDA build in `src-tauri/binaries/whisper/` is used by `tauri dev` and is offered to installed users as an in-app download instead. The macOS setup script arrives with the macOS build.

## Privacy

Your video never leaves your computer. Transcription (whisper.cpp) and rendering (FFmpeg) run locally. Cutword has no account, no cloud and no telemetry. The only network use is downloading the Whisper model and the media binaries on first setup.

## Cutword vs paid tools

<!-- TODO(launch): re-check prices and "where your media goes" against each vendor's current site before launch. -->

|                         | Descript                 | Submagic             | **Cutword**                 |
| ----------------------- | ------------------------ | -------------------- | --------------------------- |
| Price                   | from $16–24 / month     | from €12–19 / month   | **Free**                    |
| Account needed          | Yes                      | Yes                  | **No**                      |
| Where your media goes   | Their cloud              | Their cloud          | **Stays on your machine**   |
| Source code             | Closed                   | Closed               | **Open (MIT)**              |

Paid tools do a lot more (multitrack, collaboration, AI voices). Cutword does one job well: cutting talking video by its words, with good captions, for free.

## Roadmap

- [ ] **v1.1:** export the cut list as EDL / FCPXML for Premiere Pro, DaVinci Resolve and Final Cut
- [ ] Speaker labels in the transcript
- [ ] macOS builds (Apple Silicon and Intel)
- [ ] Code-signed Windows installer
- [ ] More filler-word lists per language

Not planned: overdub or voice cloning, a multitrack timeline, screen recording, cloud sync, accounts.

## FAQ

<details>
<summary><b>Is it really free?</b></summary>

Yes. Cutword is MIT-licensed open source with no paid tier, no watermark and no account.
</details>

<details>
<summary><b>Do I need a GPU?</b></summary>

No. Everything runs on the CPU. With an NVIDIA GPU on Windows, Cutword offers a one-click download of the CUDA build of whisper.cpp for transcription, and export uses NVENC, which is much faster.
</details>

<details>
<summary><b>Windows says "Windows protected your PC"</b></summary>

The v0.1 installer is not code-signed yet, so SmartScreen warns about it. Click <b>More info</b>, then <b>Run anyway</b>. Signing is on the roadmap.
</details>

<details>
<summary><b>Which languages does it understand?</b></summary>

The default `base.en` model is English. Choose the multilingual `small` or `large-v3-turbo` model for the other languages Whisper supports. Filler-word removal uses a word list per language.
</details>

<details>
<summary><b>Does it change my original file?</b></summary>

No. Edits are stored in a `.cutword.json` project file and only applied when you export a new MP4.
</details>

<details>
<summary><b>How is this different from auto-editor or autocut?</b></summary>

Those are great command-line tools. Cutword is a desktop app: you see the transcript, choose what to cut, hear the result and style the captions, all in one window.
</details>

<details>
<summary><b>Is the person in the demo real?</b></summary>

No. The man in the demo video is AI-generated (MAGI-2) and the voice is an AI voice (ElevenLabs), so we could show a realistic take with ums and a retake. Cutword itself runs fully local: the transcription, the edit and the captions in the demo were made on one PC with no cloud service.
</details>

<details>
<summary><b>Is this related to the <code>cutword</code> Chinese word-segmentation library?</b></summary>

No. This Cutword is a desktop video editor; the name means you cut words and the video is cut with them.
</details>

## Contributing

Bug reports, caption presets, filler-word lists for your language and code are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), then open an [issue](../../issues/new/choose).

## License

[MIT](LICENSE). Cutword builds on [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) and [FFmpeg](https://ffmpeg.org) (LGPL/GPL, shipped as a separate binary), with [Tauri](https://tauri.app) and [React](https://react.dev).

<sub>Descript and Submagic are trademarks of their owners. Cutword is not affiliated with them.</sub>
