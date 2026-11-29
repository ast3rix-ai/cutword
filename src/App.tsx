import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { CaptionSettings, ExportAspect, Project, Transcript as TranscriptData } from './types.ts';
import { DEFAULT_PRESET_ID } from './captions/presets.ts';
import {
  backend,
  baseName,
  isMediaPath,
  isTauri,
  mediaUrl,
  onFileDrop,
  onProgress,
  pickMedia,
  pickProject,
  pickSave,
  setWindowTitle,
  stripExt,
  type ExportResult,
  type MediaInfo,
  type Progress,
} from './lib/backend.ts';
import { historyReducer } from './lib/history.ts';
import { isNonSpeech } from './lib/cleanup.ts';
import { formatTime, keepRanges, outputDuration, PADDING, wordIndexAt } from './lib/timeline.ts';
import { exportMp4, exportSubtitles } from './app/exporting.ts';
import { createTimeStore } from './app/timeStore.ts';
import { CaptionLayer } from './app/CaptionLayer.tsx';
import { Player, type PlayerHandle } from './app/components/Player.tsx';
import { SidePanels } from './app/components/SidePanels.tsx';
import { Transcribing, Welcome } from './app/components/Start.tsx';
import { Transcript, selRange, type Selection, type TranscriptHandle } from './app/components/Transcript.tsx';
import { Export as ExportIcon, Folder, Logo, Redo, Save, Undo } from './app/icons.tsx';

interface Doc {
  mediaPath: string;
  src: string;
  info: MediaInfo;
  language: string;
  mediaDuration: number;
  projectPath: string | null;
}

const DEFAULT_CAPTIONS: CaptionSettings = { enabled: false, styleId: DEFAULT_PRESET_ID, wordsPerLine: 3, position: 'bottom' };

export default function App() {
  const [phase, setPhase] = useState<'start' | 'transcribing' | 'editor'>('start');
  const [doc, setDoc] = useState<Doc | null>(null);
  const [hist, dispatch] = useReducer(historyReducer, { words: [], past: [], future: [] });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [captions, setCaptions] = useState<CaptionSettings>(DEFAULT_CAPTIONS);
  const [aspect, setAspect] = useState<ExportAspect>('source');
  const [model, setModel] = useState('base.en');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [exportProgress, setExportProgress] = useState<Progress | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [playing, setPlaying] = useState(false);
  const job = useRef(0);

  const time = useMemo(() => createTimeStore(), []);
  const player = useRef<PlayerHandle>(null);
  const transcriptView = useRef<TranscriptHandle>(null);
  const words = hist.words;

  const ranges = useMemo(() => keepRanges(words, PADDING, doc?.mediaDuration), [words, doc?.mediaDuration]);
  const edited = outputDuration(ranges);

  // ------------------------------------------------------------------ progress + drag/drop
  useEffect(() => {
    let off = () => {};
    onProgress((p) => {
      if (p.stage === 'export') setExportProgress(p);
      else if (p.stage !== 'gpu') setProgress(p); // the GPU pack download shows its own line on the start screen
    }).then((f) => (off = f));
    return () => off();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // ------------------------------------------------------------------ loading
  const loadEditor = useCallback(async (mediaPath: string, info: MediaInfo, t: TranscriptData, project?: Partial<Project> & { path?: string }) => {
    const src = await mediaUrl(mediaPath);
    dispatch({ type: 'reset', words: t.words });
    setDoc({ mediaPath, src, info, language: t.language, mediaDuration: t.mediaDuration || info.duration, projectPath: project?.path ?? null });
    setCaptions(project?.captions ?? DEFAULT_CAPTIONS);
    setAspect(project?.export?.aspect ?? 'source');
    setSelection(null);
    setExportProgress(null);
    setExportResult(null);
    setExportError(null);
    setDirty(!project);
    setPeaks(null);
    time.set(0);
    setPhase('editor');
    void setWindowTitle(`${baseName(mediaPath)} — Cutword`);
    if (isTauri) backend.peaks(mediaPath).then(setPeaks).catch(() => {});
  }, [time]);

  const transcribePath = useCallback(
    async (path: string) => {
      const my = ++job.current;
      setError(null);
      setProgress(null);
      setPhase('transcribing');
      setDoc((d) => (d ? { ...d, mediaPath: path } : d));
      try {
        const info = await backend.probe(path);
        if (my !== job.current) return;
        if (!info.hasAudio) throw new Error('This file has no audio track, so there is nothing to transcribe.');
        const t = await backend.transcribe(path, model);
        if (my !== job.current) return;
        await loadEditor(path, info, t);
      } catch (e) {
        if (my !== job.current) return;
        setError(String(e));
        setPhase('start');
      }
    },
    [loadEditor, model],
  );

  const openProjectPath = useCallback(
    async (path: string) => {
      try {
        const p = JSON.parse(await backend.readText(path)) as Project;
        if (p.version !== 1 || !p.transcript?.words) throw new Error('Not a Cutword project file.');
        const info = await backend.probe(p.mediaPath).catch(() => {
          throw new Error(`The project's media is missing: ${p.mediaPath}`);
        });
        await loadEditor(p.mediaPath, info, p.transcript, { ...p, path });
        setToast(`Opened ${baseName(path)}`);
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e));
        setToast(String(e instanceof Error ? e.message : e));
      }
    },
    [loadEditor],
  );

  const openPath = useCallback(
    (path: string) => {
      if (/\.json$/i.test(path)) void openProjectPath(path);
      else if (isMediaPath(path)) void transcribePath(path);
      else setToast('That file type is not supported. Drop a video, an audio file or a .cutword.json project.');
    },
    [openProjectPath, transcribePath],
  );

  useEffect(() => {
    let off = () => {};
    onFileDrop((paths) => paths[0] && openPath(paths[0]), setDragOver).then((f) => (off = f));
    return () => off();
  }, [openPath]);

  const openMedia = async () => {
    const p = await pickMedia();
    if (p) openPath(p);
  };
  const openProject = async () => {
    const p = await pickProject();
    if (p) void openProjectPath(p);
  };

  const loadDemo = async () => {
    const t = (await (await fetch('/tests/fixtures/sample.transcript.json')).json()) as TranscriptData;
    const info: MediaInfo = { path: 'sample.mp4', duration: t.mediaDuration, width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: true };
    if (new URLSearchParams(location.search).get('demo') === 'clean') {
      // visual-check fixture: fillers and pauses already struck
      t.words = t.words.map((w) => (w.kind !== 'word' && (w.kind === 'filler' || w.end - w.start > 0.7) ? { ...w, deleted: true } : w));
    }
    await loadEditor('/tests/fixtures/sample.mp4', info, t);
  };

  // Browser dev only: /?demo opens the demo clip directly (used for visual checks).
  useEffect(() => {
    if (!isTauri && new URLSearchParams(location.search).has('demo')) void loadDemo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------------ editing
  const strike = useCallback((indices: number[], deleted = true) => {
    if (!indices.length) return;
    dispatch({ type: 'set', indices, deleted });
    setDirty(true);
  }, []);

  const strikeSelection = useCallback(() => {
    const r = selRange(selection);
    if (!r) return;
    const idx: number[] = [];
    for (let i = r[0]; i <= r[1]; i++) idx.push(i);
    const allDeleted = idx.every((i) => words[i]?.deleted);
    strike(idx, !allDeleted);
    if (!allDeleted) {
      // caret moves to the next kept token, like deleting text
      let n = r[1] + 1;
      while (n < words.length && words[n].deleted) n++;
      setSelection(null);
      if (n < words.length) player.current?.seek(words[n].start);
    }
  }, [selection, strike, words]);

  const onClickWord = useCallback(
    (i: number) => {
      const w = words[i];
      if (!w) return;
      if (w.deleted) {
        strike([i], false);
        setSelection(null);
      } else {
        player.current?.seek(w.start);
      }
    },
    [strike, words],
  );

  // playback highlight (imperative, every frame)
  useEffect(() => {
    if (phase !== 'editor') return;
    const update = () => transcriptView.current?.setCurrent(wordIndexAt(words, time.get()), playing);
    update();
    return time.subscribe(update);
  }, [phase, words, time, playing]);

  // ------------------------------------------------------------------ save / export
  const project = (): Project | null =>
    doc && {
      version: 1,
      mediaPath: doc.mediaPath,
      transcript: { language: doc.language, words, mediaDuration: doc.mediaDuration },
      captions,
      export: { format: 'mp4', aspect },
    };

  const save = async (as = false) => {
    const p = project();
    if (!p || !doc) return;
    if (!isTauri) {
      setToast('Saving needs the desktop app.');
      return;
    }
    let path = doc.projectPath;
    if (!path || as) path = await pickSave(`${stripExt(doc.mediaPath)}.cutword.json`, 'Cutword project', 'json');
    if (!path) return;
    await backend.writeText(path, JSON.stringify(p, null, 1));
    setDoc({ ...doc, projectPath: path });
    setDirty(false);
    setToast(`Saved ${baseName(path)}`);
  };

  const runExport = async () => {
    if (!doc) return;
    if (!isTauri) {
      setToast('Export needs the desktop app.');
      return;
    }
    setExportError(null);
    setExportResult(null);
    try {
      const r = await exportMp4({ mediaPath: doc.mediaPath, info: doc.info, words, ranges, aspect, captions });
      if (r) {
        setExportResult(r);
        setToast(`Exported ${baseName(r.output)} · ${r.duration.toFixed(1)} s`);
      } else setExportProgress(null);
    } catch (e) {
      setExportProgress(null);
      setExportError(String(e));
    }
  };

  const runSubtitles = async (kind: 'srt' | 'vtt') => {
    if (!doc || !isTauri) return setToast('Subtitle export needs the desktop app.');
    try {
      const out = await exportSubtitles({ mediaPath: doc.mediaPath, info: doc.info, words, ranges, aspect, captions }, kind);
      if (out) setToast(`Saved ${baseName(out)}`);
    } catch (e) {
      setExportError(String(e));
    }
  };

  // ------------------------------------------------------------------ keyboard
  useEffect(() => {
    if (phase !== 'editor') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: 'undo' });
        setDirty(true);
      } else if (mod && ((k === 'z' && e.shiftKey) || k === 'y')) {
        e.preventDefault();
        dispatch({ type: 'redo' });
        setDirty(true);
      } else if (mod && k === 's') {
        e.preventDefault();
        void save(e.shiftKey);
      } else if (mod && k === 'a' && !typing) {
        e.preventDefault();
        setSelection({ anchor: 0, focus: words.length - 1 });
      } else if (typing) {
        return;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        strikeSelection();
      } else if (e.key === ' ') {
        e.preventDefault();
        player.current?.toggle();
      } else if (e.key === 'Escape') {
        setSelection(null);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        const from = selection ? selection.focus : Math.max(0, wordIndexAt(words, time.get()));
        const to = Math.max(0, Math.min(words.length - 1, from + (selection ? dir : 0)));
        setSelection(e.shiftKey && selection ? { anchor: selection.anchor, focus: to } : { anchor: to, focus: to });
        transcriptView.current?.scrollToIndex(to);
        if (!e.shiftKey && !player.current?.isPlaying()) player.current?.seek(words[to].start);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------------ render
  const selCount = (() => {
    const r = selRange(selection);
    return r ? r[1] - r[0] + 1 : 0;
  })();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="wordmark">
          <Logo /> Cutword
        </div>
        {doc && phase === 'editor' && (
          <div className="file" title={doc.mediaPath}>
            {baseName(doc.projectPath ?? doc.mediaPath)}
            {dirty && <span className="dirty">· unsaved</span>}
          </div>
        )}
        <div className="spacer" />
        {phase === 'editor' && doc && (
          <>
            <div className="stat num" title="Edited length / original length">
              <strong>{formatTime(edited, true)}</strong>
              <span>of {formatTime(doc.mediaDuration, true)}</span>
              {doc.mediaDuration - edited > 0.05 && <span className="saved">−{(doc.mediaDuration - edited).toFixed(1)} s</span>}
            </div>
            <div className="sep" />
            <button className="btn ghost icon" onClick={() => dispatch({ type: 'undo' })} disabled={!hist.past.length} title="Undo (Ctrl+Z)" aria-label="Undo">
              <Undo />
            </button>
            <button className="btn ghost icon" onClick={() => dispatch({ type: 'redo' })} disabled={!hist.future.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
              <Redo />
            </button>
            <div className="sep" />
            <button className="btn ghost" onClick={openMedia} title="Open a file">
              <Folder /> Open
            </button>
            <button className="btn ghost" onClick={() => save()} title="Save project (Ctrl+S)">
              <Save /> Save
            </button>
            <button className="btn primary" onClick={runExport} disabled={!ranges.length || (!!exportProgress && exportProgress.progress < 1)}>
              <ExportIcon /> Export
            </button>
          </>
        )}
      </header>

      {phase === 'start' && (
        <Welcome
          dragOver={dragOver}
          model={model}
          onModel={setModel}
          onOpenMedia={openMedia}
          onOpenProject={openProject}
          onDemo={!isTauri ? loadDemo : undefined}
          error={error}
        />
      )}

      {phase === 'transcribing' && (
        <Transcribing
          name={doc?.mediaPath ? baseName(doc.mediaPath) : 'your file'}
          progress={progress}
          onCancel={() => {
            job.current++;
            if (isTauri) void backend.cancelTranscription().catch(() => {});
            setPhase(doc && words.length ? 'editor' : 'start');
          }}
        />
      )}

      {phase === 'editor' && doc && (
        <main className="workspace">
          <section className="transcript-pane">
            <div className="transcript-head">
              <div className="hint">
                <span>
                  <span className="kbd">Drag</span>select
                </span>
                <span>
                  <span className="kbd">Del</span>cut
                </span>
                <span>
                  <span className="kbd">Click</span>a struck word to restore
                </span>
                <span>
                  <span className="kbd">Space</span>play
                </span>
              </div>
              <div style={{ marginLeft: 'auto' }} className="num">
                {selCount > 1 ? `${selCount} selected` : `${words.filter((w) => w.kind !== 'silence' && !isNonSpeech(w.text)).length} words`}
              </div>
            </div>
            <Transcript ref={transcriptView} words={words} selection={selection} onSelect={setSelection} onClickWord={onClickWord} />
          </section>
          <aside className="side">
            <Player
              ref={player}
              src={doc.src}
              hasVideo={doc.info.hasVideo}
              videoSize={doc.info.width && doc.info.height ? { width: doc.info.width, height: doc.info.height } : null}
              duration={doc.mediaDuration}
              ranges={ranges}
              peaks={peaks}
              aspect={aspect}
              time={time}
              onPlayingChange={setPlaying}
              overlay={
                doc.info.hasVideo && doc.info.width && doc.info.height ? (
                  <CaptionLayer
                    words={words}
                    settings={captions}
                    ranges={ranges}
                    time={time}
                    source={{ width: doc.info.width, height: doc.info.height }}
                    aspect={aspect}
                  />
                ) : null
              }
            />
            <SidePanels
              words={words}
              onStrike={(i) => strike(i)}
              captions={captions}
              onCaptions={(c) => {
                setCaptions(c);
                setDirty(true);
              }}
              aspect={aspect}
              onAspect={(a) => {
                setAspect(a);
                setDirty(true);
              }}
              onExport={runExport}
              onSubtitles={runSubtitles}
              exportProgress={exportProgress}
              exportResult={exportResult}
              exportError={exportError}
              canExport={ranges.length > 0}
              editedDuration={edited}
            />
          </aside>
        </main>
      )}

      {dragOver && phase === 'editor' && <div className="drag-veil">Drop to open</div>}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
