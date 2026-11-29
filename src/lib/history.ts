// Undo/redo for word strikes. Snapshots are the `deleted` flags only (one byte per word), so long
// transcripts stay cheap.

import type { Word } from '../types.ts';

export interface HistoryState {
  words: Word[];
  past: Uint8Array[];
  future: Uint8Array[];
}

export type HistoryAction =
  | { type: 'reset'; words: Word[] }
  | { type: 'set'; indices: number[]; deleted: boolean }
  | { type: 'undo' }
  | { type: 'redo' };

const LIMIT = 300;

function flags(words: readonly Word[]): Uint8Array {
  const f = new Uint8Array(words.length);
  for (let i = 0; i < words.length; i++) f[i] = words[i].deleted ? 1 : 0;
  return f;
}

function apply(words: Word[], f: Uint8Array): Word[] {
  return words.map((w, i) => (w.deleted === !!f[i] ? w : { ...w, deleted: !!f[i] }));
}

export function historyReducer(s: HistoryState, a: HistoryAction): HistoryState {
  switch (a.type) {
    case 'reset':
      return { words: a.words, past: [], future: [] };
    case 'set': {
      const changed = a.indices.filter((i) => s.words[i] && s.words[i].deleted !== a.deleted);
      if (!changed.length) return s;
      const words = s.words.slice();
      for (const i of changed) words[i] = { ...words[i], deleted: a.deleted };
      return { words, past: [...s.past.slice(-LIMIT), flags(s.words)], future: [] };
    }
    case 'undo': {
      const prev = s.past[s.past.length - 1];
      if (!prev) return s;
      return { words: apply(s.words, prev), past: s.past.slice(0, -1), future: [flags(s.words), ...s.future] };
    }
    case 'redo': {
      const next = s.future[0];
      if (!next) return s;
      return { words: apply(s.words, next), past: [...s.past, flags(s.words)], future: s.future.slice(1) };
    }
  }
}
