import { useEffect, useState } from 'react';
import { backend, isTauri, onProgress, type GpuStatus, type ModelStatus, type Progress } from '../../lib/backend.ts';
import { Check, Folder, Upload } from '../icons.tsx';

export function Welcome(props: {
  dragOver: boolean;
  model: string;
  onModel(id: string): void;
  onOpenMedia(): void;
  onOpenProject(): void;
  onDemo?(): void;
  error: string | null;
}) {
  const [models, setModels] = useState<ModelStatus[] | null>(null);
  useEffect(() => {
    if (!isTauri) return;
    // Re-read on focus too: a model installed while this screen is open (by a transcription that
    // was cancelled, the CLI, or a manual copy) must not keep showing "148 MB download".
    const load = () => backend.listModels().then(setModels).catch(() => setModels(null));
    void load();
    window.addEventListener('focus', load);
    // ...and when a model download that kept running after "Back" finishes.
    let off = () => {};
    let gone = false;
    onProgress((p) => p.stage === 'model' && p.progress >= 1 && void load()).then((f) => (gone ? f() : (off = f)));
    return () => {
      gone = true;
      off();
      window.removeEventListener('focus', load);
    };
  }, []);

  return (
    <div className="center">
      <div className="welcome">
        <div>
          <h1>
            Edit video by deleting <s>um,</s> words.
          </h1>
          <p className="lede">Cutword transcribes on this computer, then the text is the timeline. Strike a word and it is gone from the video.</p>
        </div>

        <div className={`drop${props.dragOver ? ' over' : ''}`}>
          <Upload className="glyph" />
          <div className="big">Drop a video or audio file</div>
          <div className="row">
            <button className="btn primary" onClick={props.onOpenMedia} disabled={!isTauri}>
              Choose file
            </button>
            <button className="btn" onClick={props.onOpenProject} disabled={!isTauri}>
              <Folder /> Open project
            </button>
            {props.onDemo && (
              <button className="btn ghost" onClick={props.onDemo}>
                Try the demo clip
              </button>
            )}
          </div>
          <div className="small">MP4, MOV, MKV, WebM, MP3, WAV, M4A · nothing leaves your machine</div>
        </div>

        {props.error && <div className="note error">{props.error}</div>}

        {models && (
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Transcription model
            </div>
            <div className="models">
              {models.map((m) => (
                <button key={m.id} className="model" aria-pressed={props.model === m.id} onClick={() => props.onModel(m.id)}>
                  <span className="radio" />
                  <span>
                    <span className="label">{m.label}</span>
                    <span className="sub" style={{ display: 'block' }}>
                      {m.note}
                    </span>
                  </span>
                  <span className="meta num">
                    {m.installed ? (
                      <>
                        <Check width={12} height={12} style={{ verticalAlign: -1 }} /> Installed
                      </>
                    ) : (
                      `${m.sizeMb} MB download`
                    )}
                  </span>
                </button>
              ))}
            </div>
            <GpuOffer />
          </div>
        )}
        {!isTauri && (
          <div className="note">
            Running in a browser: file access and transcription need the desktop app (<code>npm run tauri dev</code>). The demo clip
            loads a transcript made by the same pipeline.
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One calm line under the model list: offered only when an NVIDIA driver is present and the optional
 * CUDA whisper pack is not installed. Any failure leaves transcription on the bundled CPU build.
 */
function GpuOffer() {
  const [status, setStatus] = useState<GpuStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    backend.gpuStatus().then(setStatus).catch(() => setStatus(null));
    let off = () => {};
    let gone = false;
    onProgress((p) => p.stage === 'gpu' && setProgress(p)).then((f) => (gone ? f() : (off = f)));
    return () => {
      gone = true;
      off();
    };
  }, []);

  // A download started before this screen was re-opened: follow it until it ends.
  useEffect(() => {
    if (!status?.downloading || busy) return;
    const t = window.setInterval(() => backend.gpuStatus().then(setStatus).catch(() => {}), 1500);
    return () => window.clearInterval(t);
  }, [status?.downloading, busy]);

  if (!status || !status.supported || !status.nvidia) return null;
  if (status.installed) {
    return (
      <div className="gpu-offer small">
        <Check width={12} height={12} style={{ verticalAlign: -1 }} /> Transcription uses your NVIDIA GPU
      </div>
    );
  }

  const start = async () => {
    setBusy(true);
    setNote(null);
    setProgress(null);
    try {
      await backend.installGpuPack();
      setStatus(await backend.gpuStatus());
    } catch (e) {
      const msg = String(e);
      setNote(msg.includes('cancelled') ? null : 'GPU download did not finish. Cutword keeps using the CPU.');
    } finally {
      setBusy(false);
    }
  };

  if (busy || status.downloading) {
    const p = progress?.progress ?? -1;
    return (
      <div className="gpu-offer busy">
        <span className="small">{progress?.message ?? 'Downloading the GPU build'}</span>
        <span className="small num">{p >= 0 ? `${Math.round(p * 100)}%` : ''}</span>
        <button className="btn ghost" onClick={() => void backend.cancelGpuPack()}>
          Cancel
        </button>
        <div className={`bar${p < 0 ? ' indeterminate' : ''}`}>
          <i style={{ width: `${Math.max(0, p) * 100}%` }} />
        </div>
      </div>
    );
  }

  return (
    <div className="gpu-offer">
      <button className="btn ghost" onClick={() => void start()}>
        Speed up transcription with your NVIDIA GPU (~{status.downloadMb} MB download)
      </button>
      {note && <span className="small">{note}</span>}
    </div>
  );
}

const ORDER = ['model', 'extract', 'transcribe'] as const;
const LABEL: Record<string, string> = { model: 'Get the speech model', extract: 'Read the audio', transcribe: 'Transcribe word by word' };

export function Transcribing({ name, progress, onCancel }: { name: string; progress: Progress | null; onCancel(): void }) {
  const stage = progress?.stage ?? 'extract';
  const at = ORDER.indexOf(stage as (typeof ORDER)[number]);
  return (
    <div className="center">
      <div className="progress-card">
        <div>
          <h2>Transcribing {name}</h2>
          <p className="sub">Runs locally. Short clips take seconds; an hour of audio takes a few minutes on a GPU.</p>
        </div>
        <div className="steps">
          {ORDER.map((s, i) => {
            const state = i < at ? 'done' : i === at ? 'active' : '';
            const p = i === at ? progress?.progress ?? -1 : i < at ? 1 : 0;
            return (
              <div key={s} className={`step ${state}`}>
                {state === 'done' ? <Check /> : <span className="dot" />}
                <span>{i === at && progress?.message ? progress.message : LABEL[s]}</span>
                <span className="count">{state === 'active' && p >= 0 ? `${Math.round(p * 100)}%` : ''}</span>
                {state === 'active' && (
                  <div className={`bar${p < 0 ? ' indeterminate' : ''}`}>
                    <i style={{ width: `${Math.max(0, p) * 100}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div>
          <button className="btn ghost" onClick={onCancel}>
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
