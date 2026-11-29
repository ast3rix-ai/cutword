import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Word } from '../types.ts';
import { fillerIndices, isNonSpeech, repeatIndices, silenceIndices } from './cleanup.ts';
import { historyReducer } from './history.ts';
import { keepRanges } from './timeline.ts';

const mk = (texts: string[]): Word[] =>
  texts.map((t, i) => ({
    id: 'w' + i,
    text: t,
    start: i,
    end: i + 0.8,
    deleted: false,
    kind: t === '~' ? 'silence' : /^(um|uh),?$/i.test(t) ? 'filler' : 'word',
  }));

const texts = (w: Word[], idx: number[]) => idx.map((i) => w[i].text).join(' ');

test('retakes: strike the first take, keep emphasis doubling', () => {
  const w = mk(['So', 'I', 'think', 'so', 'I', 'think', 'we', 'go.', 'the', 'the', 'end', 'is', 'really,', 'really', 'near.']);
  assert.equal(texts(w, repeatIndices(w)), 'So I think the');
});

test('fillers: single fillers and set-off phrases only', () => {
  const w = mk(['We', 'should,', 'you', 'know,', 'go.', 'Do', 'you', 'know', 'him?', 'Um,', 'yes.']);
  assert.equal(texts(w, fillerIndices(w)), 'you know, Um,');
});

test('fillers: a mentioned um between an adjective/article and a conjunction stays', () => {
  const w = mk(['looking', 'for', 'every', 'little', 'um', 'and', 'every', 'mistake.', 'hunting', 'for', 'every', 'um', 'and', 'every', 'mistake.']);
  assert.deepEqual(fillerIndices(w), []);
});

test('fillers: hesitations at clause start, set off, or mid-clause are cut', () => {
  const w = mk(['Okay,', 'so,', 'um,', 'the', 'hardest.', "It's,", 'uh,', 'finding.', 'Um', 'and', 'then', 'the', 'uh', 'store.', 'and', 'uh', 'we']);
  assert.equal(texts(w, fillerIndices(w)), 'um, uh, Um uh uh');
});

test('fillers: a quoted "um" is a mention', () => {
  const w = mk(['every', '"um"', 'counts.']);
  assert.deepEqual(fillerIndices(w), []);
});

test('fillers: bracketed non-speech tokens are cut', () => {
  const w = mk(['that.', '[clears throat]', 'You', 'words.', '[chuckles]', '(laughs)', 'it.']);
  assert.equal(texts(w, fillerIndices(w)), '[clears throat] [chuckles] (laughs)');
  assert.equal(isNonSpeech('[BLANK_AUDIO]'), true);
  assert.equal(isNonSpeech('throat]'), false);
});

test('silences above the threshold', () => {
  const w = mk(['a', '~', 'b', '~']);
  w[1].end = w[1].start + 1.5;
  assert.deepEqual(silenceIndices(w, 1000), [1]);
});

test('undo / redo restore strike flags', () => {
  let s = historyReducer({ words: mk(['a', 'b']), past: [], future: [] }, { type: 'set', indices: [0], deleted: true });
  assert.equal(s.words[0].deleted, true);
  s = historyReducer(s, { type: 'undo' });
  assert.equal(s.words[0].deleted, false);
  s = historyReducer(s, { type: 'redo' });
  assert.equal(s.words[0].deleted, true);
});

test('keepRanges: nothing deleted keeps the whole media', () => {
  const w = mk(['a', 'b']);
  w[0].start = 0.12;
  assert.deepEqual(keepRanges(w, 0.05, 2.5), [{ start: 0, end: 2.5 }]);
});
