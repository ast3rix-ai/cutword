// Plans the README demo edit with the app's own modules (clean-up passes, keep ranges, captions
// engine) and writes what `cutword-cli export` needs. Demo tooling, not part of the app.
//
//   node scripts/demo/edit-demo.ts <transcript.json> <outDir> [width height]
//
// Writes <outDir>/edited.json (transcript with the cut words struck), <outDir>/<preset>_<aspect>.ass
// for every preset at 16:9 and 9:16, and <outDir>/plan.json (keep ranges, output duration).
// The edit: strike the first take of the repeated sentence plus "Actually, wait, no, let me redo
// that.", then the one-click passes Remove fillers (with non-speech tags) and Remove pauses > 0.7 s.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaptionSettings, Transcript, Word } from '../../src/types.ts';
import { fillerIndices, norm, silenceIndices } from '../../src/lib/cleanup.ts';
import { keepRanges, outputSize } from '../../src/lib/timeline.ts';
import { outputDuration } from '../../src/captions/timing.ts';
import { buildAss } from '../../src/captions/ass.ts';
import { CAPTION_PRESETS } from '../../src/captions/presets.ts';

const [src, outDir, w = '1920', h = '1080'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const t: Transcript = JSON.parse(readFileSync(src, 'utf8'));
const words: Word[] = t.words.map((x) => ({ ...x, deleted: false }));

// 1. The retake: from the first "You record" up to and including "...let me redo that."
const n = words.map((x) => norm(x.text));
const first = n.findIndex((x, i) => x === 'you' && n[i + 1] === 'record');
const redo = n.findIndex((x, i) => x === 'redo' && n[i + 1] === 'that');
if (first < 0 || redo < first) throw new Error('retake not found');
for (let i = first; i <= redo + 1; i++) words[i].deleted = true;
const retake = words.slice(first, redo + 2).filter((x) => x.kind !== 'silence').map((x) => x.text).join(' ');

// 2. Remove fillers (includes bracketed non-speech tags), 3. remove pauses longer than 0.7 s.
const fillers = fillerIndices(words);
fillers.forEach((i) => (words[i].deleted = true));
const pauses = silenceIndices(words, 700);
pauses.forEach((i) => (words[i].deleted = true));

const ranges = keepRanges(words, 0.05, t.mediaDuration);
const dur = outputDuration(ranges);
writeFileSync(join(outDir, 'edited.json'), JSON.stringify({ ...t, words }, null, 2));

const aspects = { '16x9': 'source', '9x16': '9:16' } as const;
for (const [name, aspect] of Object.entries(aspects)) {
  const video = outputSize(Number(w), Number(h), aspect);
  for (const p of CAPTION_PRESETS) {
    const settings: CaptionSettings = { enabled: true, styleId: p.id, wordsPerLine: 3, position: 'bottom' };
    writeFileSync(join(outDir, `${p.id}_${name}.ass`), buildAss({ words, settings, video, timeBase: 'output', ranges }));
  }
}

const plan = {
  retake,
  fillers: fillers.map((i) => `${words[i].text}@${words[i].start}`),
  pauses: pauses.map((i) => `${words[i].start}-${words[i].end}`),
  ranges,
  outputDuration: Math.round(dur * 1000) / 1000,
  mediaDuration: t.mediaDuration,
};
writeFileSync(join(outDir, 'plan.json'), JSON.stringify(plan, null, 2));
console.log(JSON.stringify(plan, null, 2));
