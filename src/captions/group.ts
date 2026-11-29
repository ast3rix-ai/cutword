// Group transcript words into caption lines, and place those lines on a timeline
// (media time for the live preview, output time for the export).

import type { KeepRange, Word } from '../types.ts';
import { keepRanges, mediaToOutputTime, outputDuration, rangeIndexAt, sortWords } from './timing.ts';
import { isNonSpeech } from '../lib/cleanup.ts';

export interface CaptionWord {
  id: string;
  /** Trimmed source text (presets apply case / punctuation at render time). */
  text: string;
  start: number;
  end: number;
}

export interface CaptionLine {
  id: string;
  words: CaptionWord[];
  /** Start of the first word. */
  start: number;
  /** End of the last word. */
  end: number;
  /** When the line leaves the screen: end + hold, never past the next line's start. */
  displayEnd: number;
}

export interface GroupOptions {
  /** Maximum words per caption line (>= 1). */
  wordsPerLine: number;
  /** A pause longer than this (seconds) starts a new line. Default 0.6. */
  maxGap?: number;
  /** Maximum characters per line, counting spaces; longer chunks are split. */
  maxChars?: number;
  /** Seconds a line stays up after its last word. Default 0.5. */
  hold?: number;
  /** Keep ranges; defaults to keepRanges(words, padding). */
  ranges?: readonly KeepRange[];
  padding?: number;
}

const SENTENCE_END = /[.!?…]["'”’)\]]*$/u;
const CLAUSE_END = /[,;:–—]["'”’)\]]*$/u;

/**
 * Group the non-deleted, non-silence words into caption lines (media time).
 * A line never spans a cut: a deleted token between two words, or the two words lying in
 * different keep ranges, always ends the line. Lines also end at sentence punctuation, at
 * pauses longer than maxGap and at speaker changes; commas end a line once it has two words.
 * Within each phrase the words are spread evenly (4 words at 3 per line → 2 + 2, not 3 + 1).
 */
export function groupWords(words: readonly Word[], opts: GroupOptions): CaptionLine[] {
  const wpl = Math.max(1, Math.floor(opts.wordsPerLine || 1));
  const maxGap = opts.maxGap ?? 0.6;
  const hold = opts.hold ?? 0.5;
  const ranges = opts.ranges ?? keepRanges(words, opts.padding ?? 0.05);
  const sorted = sortWords(words);

  // 1. Split into phrases at hard breaks.
  const phrases: CaptionWord[][] = [];
  let phrase: CaptionWord[] = [];
  let prev: { word: Word; range: number } | null = null;
  let cutSincePrev = false;

  const flush = () => {
    if (phrase.length) phrases.push(phrase);
    phrase = [];
  };

  for (const w of sorted) {
    if (w.deleted) {
      cutSincePrev = true;
      continue;
    }
    if (w.kind === 'silence') continue;
    const text = w.text.replace(/\s+/g, ' ').trim();
    if (!text || isNonSpeech(text)) continue; // "[chuckles]" is not a caption word
    const range = rangeIndexAt(w.start, ranges);
    if (prev) {
      const gap = w.start - prev.word.end;
      const breakHere =
        cutSincePrev ||
        range !== prev.range ||
        gap > maxGap ||
        (w.speaker ?? '') !== (prev.word.speaker ?? '') ||
        SENTENCE_END.test(prev.word.text.trim()) ||
        (CLAUSE_END.test(prev.word.text.trim()) && phrase.length >= Math.min(2, wpl));
      if (breakHere) flush();
    }
    phrase.push({ id: w.id, text, start: w.start, end: Math.max(w.end, w.start) });
    prev = { word: w, range };
    cutSincePrev = false;
  }
  flush();

  // 2. Balance each phrase into lines of <= wpl words, then enforce maxChars.
  const chunks: CaptionWord[][] = [];
  for (const p of phrases) {
    for (const c of balance(p, wpl)) {
      for (const piece of splitByChars(c, opts.maxChars)) chunks.push(piece);
    }
  }

  // 3. Build lines with display ends.
  const lines: CaptionLine[] = chunks.map((ws) => ({
    id: `line_${ws[0].id}`,
    words: ws,
    start: ws[0].start,
    end: ws[ws.length - 1].end,
    displayEnd: ws[ws.length - 1].end,
  }));
  applyHold(lines, hold);
  return lines;
}

function balance(words: CaptionWord[], wpl: number): CaptionWord[][] {
  const n = words.length;
  const k = Math.ceil(n / wpl);
  const out: CaptionWord[][] = [];
  let idx = 0;
  for (let i = 0; i < k; i++) {
    const size = Math.floor(n / k) + (i < n % k ? 1 : 0);
    out.push(words.slice(idx, idx + size));
    idx += size;
  }
  return out;
}

function splitByChars(words: CaptionWord[], maxChars: number | undefined): CaptionWord[][] {
  if (!maxChars || maxChars <= 0) return [words];
  const out: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  let len = 0;
  for (const w of words) {
    const add = (cur.length ? 1 : 0) + w.text.length;
    if (cur.length && len + add > maxChars) {
      out.push(cur);
      cur = [];
      len = 0;
    }
    len += (cur.length ? 1 : 0) + w.text.length;
    cur.push(w);
  }
  if (cur.length) out.push(cur);
  return out;
}

function applyHold(lines: CaptionLine[], hold: number): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    let end = line.end + hold;
    if (next) end = Math.min(end, next.start);
    line.displayEnd = Math.max(end, line.end);
  }
}

export type TimeBase = 'output' | 'media';

export interface TimelineOptions extends GroupOptions {
  timeBase: TimeBase;
}

/**
 * Caption lines on the requested time base. For 'output', every word time is mapped through
 * the keep ranges (words outside them are dropped) and display ends are recomputed on the
 * output timeline, so a line never lingers across a cut.
 */
export function captionTimeline(words: readonly Word[], opts: TimelineOptions): CaptionLine[] {
  const ranges = opts.ranges ?? keepRanges(words, opts.padding ?? 0.05);
  const lines = groupWords(words, { ...opts, ranges });
  if (opts.timeBase === 'media') return lines;

  const mapped: CaptionLine[] = [];
  for (const line of lines) {
    const ws: CaptionWord[] = [];
    for (const w of line.words) {
      const s = mediaToOutputTime(w.start, ranges);
      const e = mediaToOutputTime(w.end, ranges);
      if (s === null) continue;
      ws.push({ ...w, start: s, end: Math.max(s, e ?? s) });
    }
    if (!ws.length) continue;
    mapped.push({ id: line.id, words: ws, start: ws[0].start, end: ws[ws.length - 1].end, displayEnd: 0 });
  }
  applyHold(mapped, opts.hold ?? 0.5);
  // the hold never runs past the end of the edited video (SRT/VTT cues, burned-in captions)
  const total = outputDuration(ranges);
  for (const l of mapped) l.displayEnd = Math.max(l.end, Math.min(l.displayEnd, total));
  return mapped;
}

/** The line on screen at time t (same time base as the lines), or null. */
export function lineAt(lines: readonly CaptionLine[], t: number): CaptionLine | null {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const l = lines[mid];
    if (t < l.start) hi = mid - 1;
    else if (t >= l.displayEnd) lo = mid + 1;
    else return l;
  }
  return null;
}

/** Index of the active word in a line at time t: the last word that has started (-1 before the first). */
export function activeWordIndex(line: CaptionLine, t: number): number {
  let idx = -1;
  for (let i = 0; i < line.words.length; i++) {
    if (line.words[i].start <= t) idx = i;
    else break;
  }
  return idx;
}
