import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { Word } from '../../types.ts';
import { isNonSpeech } from '../../lib/cleanup.ts';

export interface Selection {
  anchor: number;
  focus: number;
}

export function selRange(s: Selection | null): [number, number] | null {
  if (!s) return null;
  return s.anchor <= s.focus ? [s.anchor, s.focus] : [s.focus, s.anchor];
}

export interface TranscriptHandle {
  /** Mark the playing token (imperative: runs every frame without re-rendering React). */
  setCurrent(index: number, follow: boolean): void;
  scrollToIndex(index: number): void;
}

interface Props {
  words: Word[];
  selection: Selection | null;
  onSelect(sel: Selection | null): void;
  /** A click without drag on a token. */
  onClickWord(index: number, shift: boolean): void;
}

const WordSpan = memo(function WordSpan({ w, i, sel }: { w: Word; i: number; sel: boolean }) {
  if (w.kind === 'silence') {
    const d = w.end - w.start;
    return (
      <span data-i={i} className={`gap${w.deleted ? ' del' : ''}${sel ? ' sel' : ''}`} title={`Pause ${d.toFixed(1)} s`}>
        {d.toFixed(1)}s
      </span>
    );
  }
  if (isNonSpeech(w.text)) {
    // "[clears throat]": a sound, not a word — shown as a small italic tag, cut by Remove fillers
    return (
      <span data-i={i} className={`w nonspeech${w.deleted ? ' del' : ''}${sel ? ' sel' : ''}`} title="Non-speech sound">
        {w.text.trim().replace(/^[[(]\s*|\s*[\])][.,!?]*$/g, '')}
      </span>
    );
  }
  const low = w.confidence !== undefined && w.confidence < 0.45;
  const cls = `w${w.kind === 'filler' ? ' filler' : ''}${low ? ' low' : ''}${w.deleted ? ' del' : ''}${sel ? ' sel' : ''}`;
  return (
    <span data-i={i} className={cls}>
      {w.text}
    </span>
  );
});

/** Paragraph breaks: after a sentence end followed by a long pause, or a long run of sentences. */
function paragraphs(words: Word[]): number[][] {
  const paras: number[][] = [];
  let cur: number[] = [];
  let count = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    cur.push(i);
    if (w.kind !== 'silence') count++;
    const sentenceEnd = /[.!?]["')\]]*$/.test(w.text);
    const next = words[i + 1];
    const longPause = next && next.kind === 'silence' && next.end - next.start >= 1.2;
    if (sentenceEnd && (longPause || count > 70)) {
      if (longPause) {
        cur.push(i + 1); // the pause closes the paragraph
        i++;
      }
      paras.push(cur);
      cur = [];
      count = 0;
    }
  }
  if (cur.length) paras.push(cur);
  return paras;
}

export const Transcript = forwardRef<TranscriptHandle, Props>(function Transcript({ words, selection, onSelect, onClickWord }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const curEl = useRef<HTMLElement | null>(null);
  const drag = useRef<{ start: number; moved: boolean; shift: boolean } | null>(null);
  const lastUserScroll = useRef(0);
  const range = selRange(selection);
  const paras = useMemo(() => paragraphs(words), [words]);

  useImperativeHandle(
    ref,
    () => ({
      setCurrent(index, follow) {
        const el = index >= 0 ? root.current?.querySelector<HTMLElement>(`[data-i="${index}"]`) ?? null : null;
        // React may rewrite className on re-render, so check the class, not just identity.
        if (el === curEl.current && (!el || el.classList.contains('cur'))) return;
        if (curEl.current !== el) curEl.current?.classList.remove('cur');
        el?.classList.add('cur');
        curEl.current = el;
        if (el && follow && performance.now() - lastUserScroll.current > 2500) {
          const pane = root.current?.parentElement;
          if (pane) {
            const r = el.getBoundingClientRect();
            const pr = pane.getBoundingClientRect();
            if (r.top < pr.top + 80 || r.bottom > pr.bottom - 120) {
              pane.scrollTo({ top: pane.scrollTop + (r.top - pr.top) - pr.height * 0.35, behavior: 'smooth' });
            }
          }
        }
      },
      scrollToIndex(index) {
        root.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: 'nearest' });
      },
    }),
    [],
  );

  useEffect(() => {
    const pane = root.current?.parentElement;
    if (!pane) return;
    const mark = () => (lastUserScroll.current = performance.now());
    pane.addEventListener('wheel', mark, { passive: true });
    return () => pane.removeEventListener('wheel', mark);
  }, []);

  const indexOf = (e: { target: EventTarget | null }) => {
    const el = (e.target as HTMLElement | null)?.closest?.('[data-i]') as HTMLElement | null;
    return el ? Number(el.dataset.i) : -1;
  };

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      const i = indexOf(e);
      if (i < 0) {
        onSelect(null);
        return;
      }
      e.preventDefault();
      drag.current = { start: i, moved: false, shift: e.shiftKey };
      if (e.shiftKey && selection) onSelect({ anchor: selection.anchor, focus: i });
      else onSelect({ anchor: i, focus: i });
    },
    [onSelect, selection],
  );

  const onMouseOver = useCallback(
    (e: React.MouseEvent) => {
      const d = drag.current;
      if (!d || !(e.buttons & 1)) return;
      const i = indexOf(e);
      if (i < 0) return;
      if (i !== d.start) d.moved = true;
      onSelect({ anchor: d.shift && selection ? selection.anchor : d.start, focus: i });
    },
    [onSelect, selection],
  );

  useEffect(() => {
    const up = (e: MouseEvent) => {
      const d = drag.current;
      drag.current = null;
      if (d && !d.moved && !d.shift) onClickWord(d.start, e.shiftKey);
    };
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, [onClickWord]);

  return (
    <div ref={root} className="transcript" onMouseDown={onMouseDown} onMouseOver={onMouseOver} role="textbox" aria-label="Transcript" aria-multiline>
      {paras.map((p, k) => (
        <p className="para" key={k}>
          {p.map((i) => (
            <WordSpanWithSpace key={words[i].id} w={words[i]} i={i} sel={!!range && i >= range[0] && i <= range[1]} />
          ))}
        </p>
      ))}
    </div>
  );
});

function WordSpanWithSpace(props: { w: Word; i: number; sel: boolean }) {
  return (
    <>
      <WordSpan {...props} />{' '}
    </>
  );
}
