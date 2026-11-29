import { useMemo, useState } from 'react';
import type { CaptionPosition, CaptionSettings, ExportAspect, Word } from '../../types.ts';
import { CAPTION_PRESETS, cssColor, displayText } from '../../captions/presets.ts';
import { fillerIndices, repeatIndices, silenceIndices } from '../../lib/cleanup.ts';
import type { ExportResult, Progress } from '../../lib/backend.ts';
import { formatTime } from '../../lib/timeline.ts';
import { Check, Export as ExportIcon, Scissors } from '../icons.tsx';

type Tab = 'clean' | 'captions' | 'export';

export function SidePanels(props: {
  words: Word[];
  onStrike(indices: number[]): void;
  captions: CaptionSettings;
  onCaptions(c: CaptionSettings): void;
  aspect: ExportAspect;
  onAspect(a: ExportAspect): void;
  onExport(): void;
  onSubtitles(kind: 'srt' | 'vtt'): void;
  exportProgress: Progress | null;
  exportResult: ExportResult | null;
  exportError: string | null;
  canExport: boolean;
  editedDuration: number;
}) {
  const [tab, setTab] = useState<Tab>('clean');
  return (
    <>
      <div className="tabs" role="tablist">
        {(
          [
            ['clean', 'Clean up'],
            ['captions', 'Captions'],
            ['export', 'Export'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="tab" className="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="panel" role="tabpanel">
        {tab === 'clean' && <CleanupPanel words={props.words} onStrike={props.onStrike} />}
        {tab === 'captions' && <CaptionsPanel value={props.captions} onChange={props.onCaptions} />}
        {tab === 'export' && <ExportPanel {...props} />}
      </div>
    </>
  );
}

function CleanupPanel({ words, onStrike }: { words: Word[]; onStrike(i: number[]): void }) {
  const [minMs, setMinMs] = useState(700);
  const fillers = useMemo(() => fillerIndices(words), [words]);
  const silences = useMemo(() => silenceIndices(words, minMs), [words, minMs]);
  const repeats = useMemo(() => repeatIndices(words), [words]);
  const silenceSecs = silences.reduce((s, i) => s + (words[i].end - words[i].start), 0);
  const fill = ((minMs - 300) / (3000 - 300)) * 100;

  return (
    <>
      <CleanRow
        title="Filler words"
        sub={fillers.length ? `um, uh, erm and set-off "you know"` : 'None left'}
        count={fillers.length}
        onApply={() => onStrike(fillers)}
      />
      <div className="card-row">
        <div className="row">
          <div className="grow">
            <div className="label">Pauses longer than {(minMs / 1000).toFixed(1)} s</div>
            <div className="sub num">
              {silences.length} found · {silenceSecs.toFixed(1)} s of air
            </div>
          </div>
          <button className="btn" disabled={!silences.length} onClick={() => onStrike(silences)}>
            <Scissors /> Remove
          </button>
        </div>
        <input
          type="range"
          min={300}
          max={3000}
          step={100}
          value={minMs}
          onChange={(e) => setMinMs(Number(e.target.value))}
          style={{ ['--fill' as string]: `${fill}%` }}
          aria-label="Minimum pause length"
        />
      </div>
      <CleanRow
        title="Repeats and retakes"
        sub={repeats.length ? 'Keeps the last take of a repeated phrase' : 'None found'}
        count={repeats.length}
        onApply={() => onStrike(repeats)}
      />
      <p className="sub" style={{ margin: 0 }}>
        Every clean-up is one step: <span className="kbd">Ctrl</span>
        <span className="kbd">Z</span> brings it back.
      </p>
    </>
  );
}

function CleanRow({ title, sub, count, onApply }: { title: string; sub: string; count: number; onApply(): void }) {
  return (
    <div className="card-row">
      <div className="row">
        <div className="grow">
          <div className="label">
            {title} <span className="count">· {count}</span>
          </div>
          <div className="sub">{sub}</div>
        </div>
        <button className="btn" disabled={!count} onClick={onApply}>
          {count ? <Scissors /> : <Check />} {count ? 'Remove' : 'Clean'}
        </button>
      </div>
    </div>
  );
}

function CaptionsPanel({ value, onChange }: { value: CaptionSettings; onChange(c: CaptionSettings): void }) {
  const set = (patch: Partial<CaptionSettings>) => onChange({ ...value, ...patch });
  const fill = ((value.wordsPerLine - 1) / 7) * 100;
  return (
    <>
      <div className="row">
        <div className="grow">
          <div className="label">Captions</div>
          <div className="sub">Preview on the player, burned into the export</div>
        </div>
        <button className="switch" role="switch" aria-checked={value.enabled} aria-label="Captions" onClick={() => set({ enabled: !value.enabled })} />
      </div>
      <div className="presets" style={{ opacity: value.enabled ? 1 : 0.45, transition: 'opacity 200ms' }}>
        {CAPTION_PRESETS.map((p) => (
          <button key={p.id} className="preset" aria-pressed={value.styleId === p.id} onClick={() => set({ styleId: p.id, enabled: true })} title={p.description}>
            <span className="sample" style={{ fontFamily: p.font.cssStack, fontWeight: p.font.weight, letterSpacing: `${p.letterSpacingEm}em` }}>
              <span style={{ color: cssColor(p.colors.text as `#${string}`) }}>{displayText('Say', p)} </span>
              <span style={{ color: cssColor(p.colors.active as `#${string}`) }}>{displayText('less.', p)}</span>
            </span>
            <span className="name">{p.name}</span>
          </button>
        ))}
      </div>
      <div className="card-row">
        <div className="row">
          <div className="label grow">Words per line</div>
          <span className="count">{value.wordsPerLine}</span>
        </div>
        <input
          type="range"
          min={1}
          max={8}
          value={value.wordsPerLine}
          onChange={(e) => set({ wordsPerLine: Number(e.target.value) })}
          style={{ ['--fill' as string]: `${fill}%` }}
          aria-label="Words per line"
        />
        <div className="label">Position</div>
        <div className="seg">
          {(['top', 'middle', 'bottom'] as CaptionPosition[]).map((p) => (
            <button key={p} aria-pressed={value.position === p} onClick={() => set({ position: p })}>
              {p[0].toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

const STAGES: Record<string, string> = { export: 'Encoding' };

function ExportPanel(props: {
  aspect: ExportAspect;
  onAspect(a: ExportAspect): void;
  onExport(): void;
  onSubtitles(kind: 'srt' | 'vtt'): void;
  exportProgress: Progress | null;
  exportResult: ExportResult | null;
  exportError: string | null;
  canExport: boolean;
  captions: CaptionSettings;
  editedDuration: number;
}) {
  const busy = !!props.exportProgress && props.exportProgress.progress < 1;
  return (
    <>
      <div>
        <div className="label" style={{ marginBottom: 8 }}>
          Frame
        </div>
        <div className="seg">
          {(['source', '9:16', '1:1', '16:9'] as ExportAspect[]).map((a) => (
            <button key={a} aria-pressed={props.aspect === a} onClick={() => props.onAspect(a)}>
              {a === 'source' ? 'Original' : a}
            </button>
          ))}
        </div>
        <div className="sub" style={{ marginTop: 8 }}>
          {props.aspect === 'source' ? 'Keeps the original frame.' : 'Centre crop; the player shades what gets cut off.'}
        </div>
      </div>
      <div className="note">
        <span className="num">{formatTime(props.editedDuration, true)}</span> · MP4, H.264 + AAC · NVIDIA encoder when available
        {props.captions.enabled ? ' · captions burned in' : ''}
      </div>
      <button className="btn primary lg block" disabled={!props.canExport || busy} onClick={props.onExport}>
        <ExportIcon /> {busy ? 'Exporting…' : 'Export video'}
      </button>
      {props.exportProgress && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div className="row">
            <span className="sub grow" style={{ margin: 0 }}>
              {props.exportProgress.progress >= 1 ? 'Done' : STAGES[props.exportProgress.stage] ?? props.exportProgress.message}
            </span>
            <span className="count">{Math.round(Math.max(0, props.exportProgress.progress) * 100)}%</span>
          </div>
          <div className="bar">
            <i style={{ width: `${Math.max(0, props.exportProgress.progress) * 100}%` }} />
          </div>
        </div>
      )}
      {props.exportResult && !busy && (
        <div className="note">
          Saved {props.exportResult.output.split(/[\\/]/).pop()} · {props.exportResult.duration.toFixed(1)} s ·{' '}
          {props.exportResult.encoder === 'h264_nvenc' ? 'NVENC' : props.exportResult.encoder}
        </div>
      )}
      {props.exportError && <div className="note error">{props.exportError}</div>}
      <div className="row">
        <button className="btn grow" style={{ justifyContent: 'center' }} disabled={!props.canExport} onClick={() => props.onSubtitles('srt')}>
          Export SRT
        </button>
        <button className="btn grow" style={{ justifyContent: 'center' }} disabled={!props.canExport} onClick={() => props.onSubtitles('vtt')}>
          Export VTT
        </button>
      </div>
      <p className="sub" style={{ margin: 0 }}>
        Subtitle times follow the edited video.
      </p>
    </>
  );
}
