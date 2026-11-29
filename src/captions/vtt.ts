// WebVTT export (output time by default).

import type { Word } from '../types.ts';
import { clockTime, lineText, plainCues, type PlainSubtitleOptions } from './srt.ts';

export function escapeVttText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildVtt(words: readonly Word[], opts: PlainSubtitleOptions = {}): string {
  const cues = plainCues(words, opts);
  const body = cues
    .map((c) => `${clockTime(c.start, '.')} --> ${clockTime(c.displayEnd, '.')}\n${escapeVttText(lineText(c).replace(/\r?\n/g, ' '))}\n`)
    .join('\n');
  return `WEBVTT\n\n${body}`;
}
