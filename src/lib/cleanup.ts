// One-click clean-up passes. Each returns the indices to strike; the editor applies them as one
// undoable step.

import type { Word } from '../types.ts';

export function norm(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');
}

/** Multi-word fillers: only struck when set off by punctuation (", you know,") to avoid "do you know". */
const PHRASE_FILLERS: string[][] = [
  ['you', 'know'],
  ['i', 'mean'],
  ['sort', 'of'],
  ['kind', 'of'],
];
const SINGLE_FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'ah', 'hmm', 'hm', 'mm', 'mhm', 'äh', 'ähm', 'euh', 'ehm']);

/** Non-speech tags whisper writes in brackets: "[clears throat]", "[chuckles]", "(laughs)". */
export function isNonSpeech(text: string): boolean {
  const t = text.trim().replace(/[.,!?]+$/, '');
  return /^\[.*\]$/.test(t) || /^\(.*\)$/.test(t);
}

/** Words after which "um"/"uh" is being talked about, not said ("every little um and every mistake"). */
const MENTION_BEFORE = new Set(['a', 'an', 'the', 'every', 'each', 'any', 'little', 'single', 'word', 'say', 'says', 'said', 'saying']);
const CONJUNCTIONS = new Set(['and', 'or', 'but', 'nor']);

/**
 * A filler word is a hesitation (cut it) unless it is quoted, or it sits between an article or
 * adjective and a conjunction with no punctuation ("every little um and"): then it is a mention.
 * Set off by commas, at a clause start, or anywhere else it counts as a hesitation.
 */
export function isHesitation(prev: string | undefined, text: string, next: string | undefined): boolean {
  if (/["“”]/.test(text)) return false;
  if (prev === undefined || next === undefined) return true;
  const prevEndsClause = /[,.!?;:\-—…]$/.test(prev.trim());
  return !(!prevEndsClause && MENTION_BEFORE.has(norm(prev)) && CONJUNCTIONS.has(norm(next)));
}

export function fillerIndices(words: readonly Word[]): number[] {
  const out: number[] = [];
  const spoken = words.map((w, i) => ({ w, i })).filter((x) => x.w.kind !== 'silence');
  for (let k = 0; k < spoken.length; k++) {
    const { w, i } = spoken[k];
    if (w.deleted) continue;
    if (isNonSpeech(w.text)) {
      out.push(i);
      continue;
    }
    if (w.kind === 'filler' || SINGLE_FILLERS.has(norm(w.text))) {
      if (isHesitation(spoken[k - 1]?.w.text, w.text, spoken[k + 1]?.w.text)) out.push(i);
      continue;
    }
    for (const phrase of PHRASE_FILLERS) {
      const slice = spoken.slice(k, k + phrase.length);
      if (slice.length < phrase.length || slice.some((s, j) => norm(s.w.text) !== phrase[j])) continue;
      const last = slice[slice.length - 1].w.text;
      const before = k > 0 ? spoken[k - 1].w.text : '.';
      const setOff = /[,.!?;:]$/.test(last) && /[,.!?;:]$/.test(before);
      if (setOff) slice.forEach((s) => out.push(s.i));
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

export function silenceIndices(words: readonly Word[], minMs: number): number[] {
  return words
    .map((w, i) => ({ w, i }))
    .filter(({ w }) => w.kind === 'silence' && !w.deleted && (w.end - w.start) * 1000 >= minMs)
    .map(({ i }) => i);
}

/**
 * Retakes: a phrase of 1..maxN words immediately repeated ("so I think, so I think we") — strike the
 * first occurrence, keep the later take. Single-word repeats only count when they are not a
 * deliberate doubling such as "really, really" (both carry the same punctuation) — we keep those.
 */
export function repeatIndices(words: readonly Word[], maxN = 6): number[] {
  const spoken = words.map((w, i) => ({ w, i })).filter((x) => x.w.kind !== 'silence' && !x.w.deleted);
  const keys = spoken.map((s) => norm(s.w.text));
  const out = new Set<number>();
  let k = 0;
  while (k < spoken.length) {
    let matched = 0;
    for (let n = Math.min(maxN, Math.floor((spoken.length - k) / 2)); n >= 1; n--) {
      let same = true;
      for (let j = 0; j < n; j++) {
        if (!keys[k + j] || keys[k + j] !== keys[k + n + j]) {
          same = false;
          break;
        }
      }
      if (!same) continue;
      if (n === 1) {
        // "really, really" / "very very" emphasis: keep. "the the" (no punctuation): strike.
        const a = spoken[k].w.text;
        if (/[,!]$/.test(a) || ['very', 'really', 'so', 'no', 'yeah', 'bye'].includes(keys[k])) continue;
      }
      matched = n;
      break;
    }
    if (matched) {
      for (let j = 0; j < matched; j++) out.add(spoken[k + j].i);
      k += matched;
    } else k++;
  }
  return [...out].sort((a, b) => a - b);
}
