// Timeline mapping between media time (the source file) and output time (the exported cut).
// The live preview plays the source and skips deleted ranges, so it works in media time;
// burned-in and exported captions must use output time.

import type { KeepRange, Word } from '../types.ts';

const EPS = 1e-6;

/** Words in transcript (time) order; stable for equal starts. */
export function sortWords(words: readonly Word[]): Word[] {
  return words
    .map((w, i) => ({ w, i }))
    .sort((a, b) => a.w.start - b.w.start || a.i - b.i)
    .map((x) => x.w);
}

/**
 * Media ranges kept in the export, built from the non-deleted words.
 *
 * - Consecutive kept tokens (no deleted token between them) form one range, so natural pauses
 *   shorter than the silence threshold stay in the cut.
 * - Each range is padded by `padding` seconds on both sides, but never into a neighbouring
 *   deleted token (so struck audio does not leak back in), never below 0 and never past
 *   `mediaDuration`.
 * - Overlapping or touching ranges are merged.
 */
export function keepRanges(
  words: readonly Word[],
  padding = 0.05,
  mediaDuration = Number.POSITIVE_INFINITY,
): KeepRange[] {
  const sorted = sortWords(words);
  const pad = Math.max(0, padding);
  const raw: KeepRange[] = [];

  let i = 0;
  while (i < sorted.length) {
    if (sorted[i].deleted) {
      i++;
      continue;
    }
    let j = i;
    let runEnd = sorted[i].end;
    while (j + 1 < sorted.length && !sorted[j + 1].deleted) {
      j++;
      runEnd = Math.max(runEnd, sorted[j].end);
    }
    const first = sorted[i];
    const prev = i > 0 ? sorted[i - 1] : undefined; // deleted, if present
    const next = j + 1 < sorted.length ? sorted[j + 1] : undefined; // deleted, if present

    let start = first.start - pad;
    if (prev) start = Math.max(start, prev.end);
    start = Math.min(start, first.start);

    let end = runEnd + pad;
    if (next) end = Math.min(end, next.start);
    end = Math.max(end, runEnd);

    start = Math.max(0, start);
    end = Math.min(mediaDuration, end);
    if (end - start > EPS) raw.push({ start, end });
    i = j + 1;
  }

  raw.sort((a, b) => a.start - b.start);
  const merged: KeepRange[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end + EPS) {
      last.end = Math.max(last.end, r.end);
    } else {
      merged.push({ start: r.start, end: r.end });
    }
  }
  return merged;
}

/** Total output duration of the ranges. */
export function outputDuration(ranges: readonly KeepRange[]): number {
  let total = 0;
  for (const r of ranges) total += r.end - r.start;
  return total;
}

/** Index of the range containing media time `t` (inclusive at both ends), or -1. */
export function rangeIndexAt(t: number, ranges: readonly KeepRange[]): number {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (t < r.start - EPS) hi = mid - 1;
    else if (t > r.end + EPS) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** Media time → output time. Returns null when `t` falls inside a cut (not exported). */
export function mediaToOutputTime(t: number, ranges: readonly KeepRange[]): number | null {
  const idx = rangeIndexAt(t, ranges);
  if (idx < 0) return null;
  let offset = 0;
  for (let k = 0; k < idx; k++) offset += ranges[k].end - ranges[k].start;
  const r = ranges[idx];
  return offset + Math.min(Math.max(t, r.start), r.end) - r.start;
}

/**
 * Output time → media time. At a boundary between two ranges the later range wins
 * (playback continues after the cut). Returns null outside [0, outputDuration].
 */
export function outputToMediaTime(t: number, ranges: readonly KeepRange[]): number | null {
  if (t < -EPS || ranges.length === 0) return null;
  let offset = 0;
  for (let k = 0; k < ranges.length; k++) {
    const r = ranges[k];
    const len = r.end - r.start;
    const isLast = k === ranges.length - 1;
    if (t < offset + len - EPS || (isLast && t <= offset + len + EPS)) {
      return r.start + Math.min(Math.max(t - offset, 0), len);
    }
    offset += len;
  }
  return null;
}

/**
 * For preview playback: if media time `t` is inside a cut, the media time to jump to
 * (start of the next kept range), or null when `t` is already kept or after the last range.
 */
export function nextKeptTime(t: number, ranges: readonly KeepRange[]): number | null {
  if (rangeIndexAt(t, ranges) >= 0) return null;
  for (const r of ranges) if (r.start > t) return r.start;
  return null;
}
