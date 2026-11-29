import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Word } from '../types.ts';
import { activeWordIndex, captionTimeline, groupWords, lineAt } from './group.ts';
import { keepRanges, rangeIndexAt, sortWords } from './timing.ts';

function makeWords(texts: string[], opts: { gap?: number; dur?: number; deleted?: number[]; silenceAfter?: number[] } = {}): Word[] {
  const out: Word[] = [];
  let t = 0;
  texts.forEach((text, i) => {
    const dur = opts.dur ?? 0.3;
    out.push({ id: `w_${i}`, text, start: t, end: t + dur, deleted: opts.deleted?.includes(i) ?? false, kind: 'word' });
    t += dur + (opts.gap ?? 0.05);
    if (opts.silenceAfter?.includes(i)) {
      out.push({ id: `s_${i}`, text: '', start: t, end: t + 1, deleted: false, kind: 'silence' });
      t += 1;
    }
  });
  return out;
}

test('output timeline: the last line does not outlast the edited video', () => {
  const words = makeWords(['one', 'two', 'three']);
  const ranges = [{ start: 0, end: words[2].end }];
  const lines = captionTimeline(words, { wordsPerLine: 3, timeBase: 'output', ranges, hold: 0.5 });
  assert.equal(lines[lines.length - 1].displayEnd, words[2].end);
});

test('non-speech tags never become caption words', () => {
  const words = makeWords(['words.', '[chuckles]', 'That', 'is', 'it.']);
  const lines = groupWords(words, { wordsPerLine: 4 });
  assert.deepEqual(lines.flatMap((l) => l.words.map((w) => w.text)), ['words.', 'That', 'is', 'it.']);
});

test('groupWords respects wordsPerLine and balances phrases', () => {
  const lines = groupWords(makeWords(['one', 'two', 'three', 'four']), { wordsPerLine: 3 });
  assert.deepEqual(
    lines.map((l) => l.words.map((w) => w.text)),
    [
      ['one', 'two'],
      ['three', 'four'],
    ],
  );
  const lines2 = groupWords(makeWords(['a', 'b', 'c', 'd', 'e', 'f', 'g']), { wordsPerLine: 3 });
  assert.ok(lines2.every((l) => l.words.length <= 3));
  assert.equal(lines2.reduce((n, l) => n + l.words.length, 0), 7);
});

test('groupWords breaks at sentence ends, commas (2+ words), long gaps and silences', () => {
  const lines = groupWords(makeWords(['Hello.', 'So,', 'right,', 'we', 'go', 'now']), { wordsPerLine: 4 });
  assert.deepEqual(
    lines.map((l) => l.words.map((w) => w.text).join(' ')),
    ['Hello.', 'So, right,', 'we go now'],
  );
  const gapLines = groupWords(makeWords(['a', 'b', 'c', 'd'], { gap: 0.7 }), { wordsPerLine: 4 });
  assert.equal(gapLines.length, 4);
  const silLines = groupWords(makeWords(['a', 'b', 'c', 'd'], { silenceAfter: [1] }), { wordsPerLine: 4 });
  assert.deepEqual(
    silLines.map((l) => l.words.map((w) => w.text).join(' ')),
    ['a b', 'c d'],
  );
});

test('groupWords excludes deleted and silence tokens', () => {
  const words = makeWords(['keep', 'drop', 'keep2'], { deleted: [1], silenceAfter: [0] });
  const all = groupWords(words, { wordsPerLine: 5 }).flatMap((l) => l.words.map((w) => w.id));
  assert.deepEqual(all, ['w_0', 'w_2']);
});

test('groupWords never spans a cut (randomised)', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let iter = 0; iter < 200; iter++) {
    const n = 5 + Math.floor(rand() * 40);
    const texts = Array.from({ length: n }, (_, i) => (rand() < 0.1 ? `w${i}.` : `w${i}`));
    const deleted = texts.map((_, i) => i).filter(() => rand() < 0.25);
    const words = makeWords(texts, { gap: rand() * 0.3, deleted });
    const wpl = 1 + Math.floor(rand() * 6);
    const ranges = keepRanges(words, 0.05);
    const sorted = sortWords(words);
    const pos = new Map(sorted.map((w, i) => [w.id, i]));
    for (const line of groupWords(words, { wordsPerLine: wpl, ranges })) {
      assert.ok(line.words.length <= wpl);
      const r0 = rangeIndexAt(line.words[0].start, ranges);
      for (const cw of line.words) assert.equal(rangeIndexAt(cw.start, ranges), r0, 'line spans two keep ranges');
      const a = pos.get(line.words[0].id)!;
      const b = pos.get(line.words[line.words.length - 1].id)!;
      for (let i = a; i <= b; i++) assert.equal(sorted[i].deleted, false, 'line spans a deleted word');
    }
  }
});

test('groupWords splits on maxChars and holds lines until the next one', () => {
  const lines = groupWords(makeWords(['extraordinary', 'circumstances', 'here']), { wordsPerLine: 3, maxChars: 16 });
  assert.equal(lines.length, 3);
  for (let i = 0; i < lines.length - 1; i++) assert.ok(lines[i].displayEnd <= lines[i + 1].start + 1e-9);
  assert.ok(lines[lines.length - 1].displayEnd > lines[lines.length - 1].end);
});

test('captionTimeline maps to output time and closes the gap left by a cut', () => {
  // "a b" | deleted "c" (1 s) | "d e."
  const words: Word[] = [
    { id: '1', text: 'a', start: 1.0, end: 1.3, deleted: false, kind: 'word' },
    { id: '2', text: 'b', start: 1.35, end: 1.6, deleted: false, kind: 'word' },
    { id: '3', text: 'c', start: 1.65, end: 2.65, deleted: true, kind: 'word' },
    { id: '4', text: 'd', start: 2.7, end: 3.0, deleted: false, kind: 'word' },
    { id: '5', text: 'e.', start: 3.05, end: 3.3, deleted: false, kind: 'word' },
  ];
  const media = captionTimeline(words, { wordsPerLine: 4, timeBase: 'media' });
  const out = captionTimeline(words, { wordsPerLine: 4, timeBase: 'output' });
  assert.equal(media.length, 2); // the cut splits the line
  assert.equal(out.length, 2);
  // ranges: [0.95, 1.65], [2.65, 3.35] → 'd' starts at 0.70 + 0.05 = 0.75 output
  assert.ok(Math.abs(out[0].words[0].start - 0.05) < 1e-9);
  assert.ok(Math.abs(out[1].words[0].start - 0.75) < 1e-9);
  assert.ok(out[0].displayEnd <= out[1].start + 1e-9);
});

test('lineAt and activeWordIndex', () => {
  const lines = groupWords(makeWords(['a', 'b', 'c', 'd']), { wordsPerLine: 2 });
  assert.equal(lineAt(lines, -1), null);
  const l = lineAt(lines, 0.4)!;
  assert.equal(l.id, lines[0].id);
  assert.equal(activeWordIndex(l, 0.1), 0);
  assert.equal(activeWordIndex(l, 0.4), 1);
  assert.equal(lineAt(lines, 0.75)!.id, lines[1].id);
  assert.equal(lineAt(lines, 100), null);
});
