// Timeline helpers for the editor. Keep-range maths lives in src/captions/timing.ts so the preview,
// the export cut list and the caption timings can never disagree; this module re-exports it.

export {
  mediaToOutputTime,
  nextKeptTime,
  outputDuration,
  outputToMediaTime,
  rangeIndexAt,
} from '../captions/timing.ts';

import type { KeepRange, Word } from '../types.ts';
import { keepRanges as baseKeepRanges, sortWords } from '../captions/timing.ts';

export const PADDING = 0.05;

/**
 * keepRanges from the captions engine, plus: when the first / last token is kept, the range reaches
 * the very start / end of the media (the few ms before the first word are not a cut). With nothing
 * deleted, the edit is exactly the source.
 */
export function keepRanges(words: readonly Word[], padding = PADDING, mediaDuration?: number): KeepRange[] {
  const ranges = baseKeepRanges(words, padding, mediaDuration ?? Number.POSITIVE_INFINITY);
  if (!ranges.length || !words.length) return ranges;
  const sorted = sortWords(words);
  if (!sorted[0].deleted) ranges[0] = { ...ranges[0], start: 0 };
  const last = sorted[sorted.length - 1];
  if (!last.deleted && mediaDuration && Number.isFinite(mediaDuration)) {
    ranges[ranges.length - 1] = { ...ranges[ranges.length - 1], end: Math.max(ranges[ranges.length - 1].end, mediaDuration) };
  }
  return ranges;
}

/** Index of the token playing at media time t (last token whose start <= t, if t < its end + slack). */
export function wordIndexAt(words: readonly Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best >= 0 && t > words[best].end + 0.25) return -1;
  return best;
}

/** Output frame size for a centre crop (mirrors export.rs `output_size`). */
export function outputSize(w: number, h: number, aspect: string): { width: number; height: number } {
  const ratio = aspect === '9:16' ? 9 / 16 : aspect === '1:1' ? 1 : aspect === '16:9' ? 16 / 9 : null;
  const even = (x: number) => Math.max(2, Math.floor(x / 2) * 2);
  if (!ratio) return { width: even(w), height: even(h) };
  return w / h > ratio ? { width: even(h * ratio), height: even(h) } : { width: even(w), height: even(w / ratio) };
}

export function formatTime(s: number, withTenths = false): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  const whole = Math.floor(sec);
  const base = `${m}:${String(whole).padStart(2, '0')}`;
  return withTenths ? `${base}.${Math.floor((sec - whole) * 10)}` : base;
}
