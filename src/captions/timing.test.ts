import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Word } from '../types.ts';
import { keepRanges, mediaToOutputTime, nextKeptTime, outputDuration, outputToMediaTime } from './timing.ts';

let n = 0;
const w = (text: string, start: number, end: number, deleted = false, kind: Word['kind'] = 'word'): Word => ({
  id: `w_${n++}`,
  text,
  start,
  end,
  deleted,
  kind,
});
const close = (a: number | null, b: number) => {
  assert.notEqual(a, null);
  assert.ok(Math.abs((a as number) - b) < 1e-9, `${a} != ${b}`);
};

test('keepRanges: consecutive kept words form one range including natural pauses', () => {
  const r = keepRanges([w('a', 1, 1.4), w('b', 1.6, 2.0), w('c', 2.1, 2.5)], 0.05);
  assert.deepEqual(r.length, 1);
  close(r[0].start, 0.95);
  close(r[0].end, 2.55);
});

test('keepRanges: deleted word splits ranges and padding never reaches into it', () => {
  const r = keepRanges([w('a', 1, 1.4), w('um', 1.42, 1.8, true), w('b', 1.83, 2.2)], 0.05);
  assert.equal(r.length, 2);
  close(r[0].start, 0.95);
  close(r[0].end, 1.42); // clamped to the deleted word's start, not 1.45
  close(r[1].start, 1.8); // 1.83 - 0.05 = 1.78, clamped to the deleted word's end
});

test('keepRanges: clamps to 0 and mediaDuration', () => {
  const r = keepRanges([w('a', 0.01, 0.5), w('b', 9.9, 9.99)], 0.05, 10);
  assert.equal(r.length, 1);
  close(r[0].start, 0);
  close(r[0].end, 10);
});

test('keepRanges: overlapping padded ranges merge; unsorted input is sorted', () => {
  const words = [w('c', 2.0, 2.4), w('x', 1.5, 1.52, true), w('a', 1.0, 1.49)];
  const r = keepRanges(words, 0.05);
  // a: [0.95, 1.5] (end clamped to x.start=1.5), c: [max(1.95, 1.52)=1.95, 2.45] → separate
  assert.equal(r.length, 2);
  const r2 = keepRanges([w('a', 1, 1.2), w('b', 1.3, 1.4, true), w('c', 1.31, 1.5)], 0.2);
  // a → [0.8, 1.3] (clamped at b), c → [1.31, 1.7] (b overlaps c, so c keeps its own start)
  assert.equal(r2.length, 2);
  // Touching ranges merge.
  const r3 = keepRanges([w('a', 1, 1.2), w('z', 1.2, 1.2, true), w('c', 1.2, 1.5)], 0.05);
  assert.equal(r3.length, 1);
  close(r3[0].start, 0.95);
  close(r3[0].end, 1.55);
});

test('keepRanges: kept silence tokens are kept media, deleted silence is a cut', () => {
  const r = keepRanges([w('a', 0, 1), w('', 1, 3, false, 'silence'), w('b', 3, 4)], 0);
  assert.deepEqual(r, [{ start: 0, end: 4 }]);
  const r2 = keepRanges([w('a', 0, 1), w('', 1, 3, true, 'silence'), w('b', 3, 4)], 0);
  assert.deepEqual(r2, [
    { start: 0, end: 1 },
    { start: 3, end: 4 },
  ]);
});

test('keepRanges: everything deleted → no ranges', () => {
  assert.deepEqual(keepRanges([w('a', 0, 1, true), w('b', 1, 2, true)]), []);
  assert.deepEqual(keepRanges([]), []);
});

test('mediaToOutputTime / outputToMediaTime map through ranges and round-trip', () => {
  const ranges = [
    { start: 1, end: 3 },
    { start: 5, end: 6 },
    { start: 10, end: 12 },
  ];
  assert.equal(outputDuration(ranges), 5);
  close(mediaToOutputTime(1, ranges), 0);
  close(mediaToOutputTime(2.5, ranges), 1.5);
  close(mediaToOutputTime(5.5, ranges), 2.5);
  close(mediaToOutputTime(12, ranges), 5);
  assert.equal(mediaToOutputTime(4, ranges), null); // inside a cut
  assert.equal(mediaToOutputTime(0.5, ranges), null);
  assert.equal(mediaToOutputTime(13, ranges), null);

  close(outputToMediaTime(0, ranges), 1);
  close(outputToMediaTime(2, ranges), 5); // boundary: later range wins
  close(outputToMediaTime(3.5, ranges), 10.5);
  close(outputToMediaTime(5, ranges), 12);
  assert.equal(outputToMediaTime(5.01, ranges), null);
  assert.equal(outputToMediaTime(-1, ranges), null);

  for (let t = 0; t < 5; t += 0.037) {
    const media = outputToMediaTime(t, ranges);
    close(mediaToOutputTime(media as number, ranges), t);
  }
});

test('nextKeptTime jumps over cuts', () => {
  const ranges = [
    { start: 1, end: 3 },
    { start: 5, end: 6 },
  ];
  assert.equal(nextKeptTime(2, ranges), null);
  assert.equal(nextKeptTime(4, ranges), 5);
  assert.equal(nextKeptTime(0, ranges), 1);
  assert.equal(nextKeptTime(7, ranges), null);
});
