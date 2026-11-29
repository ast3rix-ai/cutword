// Plain SubRip export (output time by default).

import type { KeepRange, Word } from '../types.ts';
import { captionTimeline, type CaptionLine, type TimeBase } from './group.ts';

export interface PlainSubtitleOptions {
  /** Words per cue. Default 8. */
  wordsPerLine?: number;
  /** Characters per cue before splitting. Default 42 (broadcast single-line limit). */
  maxChars?: number;
  timeBase?: TimeBase;
  ranges?: readonly KeepRange[];
  padding?: number;
}

export function plainCues(words: readonly Word[], opts: PlainSubtitleOptions = {}): CaptionLine[] {
  return captionTimeline(words, {
    wordsPerLine: opts.wordsPerLine ?? 8,
    maxChars: opts.maxChars ?? 42,
    timeBase: opts.timeBase ?? 'output',
    ranges: opts.ranges,
    padding: opts.padding,
    hold: 0.3,
  });
}

/** Seconds → HH:MM:SS,mmm (sep ',') or HH:MM:SS.mmm (sep '.'). */
export function clockTime(seconds: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(r).padStart(3, '0')}`;
}

export function lineText(line: CaptionLine): string {
  return line.words.map((w) => w.text).join(' ');
}

export function buildSrt(words: readonly Word[], opts: PlainSubtitleOptions = {}): string {
  const cues = plainCues(words, opts);
  return cues
    .map((c, i) => `${i + 1}\n${clockTime(c.start, ',')} --> ${clockTime(c.displayEnd, ',')}\n${lineText(c).replace(/\r?\n/g, ' ')}\n`)
    .join('\n');
}
