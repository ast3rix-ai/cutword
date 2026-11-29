// Captions integration: the live animated preview comes from src/captions/CaptionOverlay.tsx (the
// captions engine), drawn over the player stage. The stage box has the video's exact aspect ratio,
// so the overlay's videoBox is simply the stage size. Export burn-in: src/app/exporting.ts (buildAss).
import { useEffect, useRef, useState } from 'react';
import type { CaptionSettings, ExportAspect, KeepRange, Word } from '../types.ts';
import { outputSize } from '../lib/timeline.ts';
import { CaptionOverlay } from '../captions/CaptionOverlay.tsx';
import { useTime, type TimeStore } from './timeStore.ts';

export interface CaptionLayerProps {
  words: Word[];
  settings: CaptionSettings;
  ranges: KeepRange[];
  time: TimeStore;
  /** Source frame size and export framing: with a 9:16 / 1:1 reframe the captions preview inside the crop. */
  source: { width: number; height: number };
  aspect: ExportAspect;
}

export function CaptionLayer({ words, settings, ranges, time, source, aspect }: CaptionLayerProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const t = useTime(time);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={box} className="caption-layer">
      {settings.enabled && size.width > 0 && (
        <CaptionOverlay words={words} settings={settings} currentTime={t} videoBox={cropBox(size, source, aspect)} ranges={ranges} />
      )}
    </div>
  );
}

/** The on-screen rect of the exported frame: the centre crop of the stage (the stage = full source frame). */
function cropBox(stage: { width: number; height: number }, source: { width: number; height: number }, aspect: ExportAspect) {
  if (aspect === 'source') return stage;
  const out = outputSize(source.width, source.height, aspect);
  const width = (stage.width * out.width) / source.width;
  const height = (stage.height * out.height) / source.height;
  return { width, height, left: (stage.width - width) / 2, top: (stage.height - height) / 2 };
}
