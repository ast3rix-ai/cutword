// Live animated caption preview, drawn over the video player with CSS.
// Uses the same presets, metrics and line grouping as the burned-in ASS (ass.ts), in media
// time (the preview plays the source and skips cuts).

import { useMemo, type CSSProperties, type ReactElement } from 'react';
import type { CaptionSettings, KeepRange, Word } from '../types.ts';
import { activeWordIndex, captionTimeline, lineAt, type CaptionLine } from './group.ts';
import { lineFitScale } from './ass.ts';
import {
  captionMetrics,
  cssColor,
  displayText,
  getPreset,
  type CaptionMetrics,
  type CaptionPreset,
} from './presets.ts';

/** The rectangle the video occupies inside the player, in CSS px (letterboxing excluded). */
export interface VideoBox {
  width: number;
  height: number;
  left?: number;
  top?: number;
}

export interface CaptionOverlayProps {
  words: readonly Word[];
  settings: CaptionSettings;
  /** Current playback position in MEDIA time (seconds). Feed it from requestAnimationFrame for smooth karaoke. */
  currentTime: number;
  videoBox: VideoBox;
  /** Override the preset looked up from settings.styleId. */
  preset?: CaptionPreset;
  /** Keep ranges, if the caller already has them (defaults to keepRanges(words)). */
  ranges?: readonly KeepRange[];
  className?: string;
}

const KEYFRAMES = '@keyframes cutword-caption-in{from{opacity:0}to{opacity:1}}';
const POP_EASE = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
/** libass \blur is roughly a Gaussian sigma; CSS blur radius is about 2 sigma. */
const BLUR_TO_CSS = 1.6;

export function CaptionOverlay(props: CaptionOverlayProps): ReactElement | null {
  const { words, settings, currentTime, videoBox, ranges, className } = props;
  const preset = props.preset ?? getPreset(settings.styleId);
  const m = useMemo(
    () => captionMetrics(preset, { width: videoBox.width, height: videoBox.height }, settings.position),
    [preset, videoBox.width, videoBox.height, settings.position],
  );
  const lines = useMemo(
    () =>
      captionTimeline(words, {
        wordsPerLine: settings.wordsPerLine,
        maxChars: m.maxChars,
        timeBase: 'media',
        ranges,
      }),
    [words, settings.wordsPerLine, m.maxChars, ranges],
  );

  if (!settings.enabled || videoBox.width <= 0 || videoBox.height <= 0) return null;
  const line = lineAt(lines, currentTime);

  const frame: CSSProperties = {
    position: 'absolute',
    left: videoBox.left ?? 0,
    top: videoBox.top ?? 0,
    width: videoBox.width,
    height: videoBox.height,
    pointerEvents: 'none',
    overflow: 'hidden',
    userSelect: 'none',
  };

  return (
    <div className={className} style={frame} aria-hidden="true">
      <style>{KEYFRAMES}</style>
      {line ? <Line key={line.id} line={line} preset={preset} m={m} settings={settings} t={currentTime} /> : null}
    </div>
  );
}

function Line(props: { line: CaptionLine; preset: CaptionPreset; m: CaptionMetrics; settings: CaptionSettings; t: number }) {
  const { line, preset: p, m, settings, t } = props;
  const texts = line.words.map((w) => displayText(w.text, p));
  const fit = lineFitScale(texts, m.maxChars);
  const fontSize = m.fontSize * fit;
  const k = activeWordIndex(line, t);

  const pos: CSSProperties =
    settings.position === 'top'
      ? { top: m.marginV }
      : settings.position === 'middle'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : { bottom: m.marginV };

  const wrap: CSSProperties = {
    position: 'absolute',
    left: m.marginH,
    right: m.marginH,
    ...pos,
    textAlign: 'center',
    fontFamily: p.font.cssStack,
    fontWeight: p.font.weight,
    // libass sizes the font cell (ascent + descent), CSS sizes the em.
    fontSize: fontSize / p.font.cellEm,
    lineHeight: `${fontSize}px`,
    letterSpacing: m.letterSpacing * fit,
    color: cssColor(p.colors.text),
    isolation: 'isolate',
    animation: p.fadeInMs > 0 ? `cutword-caption-in ${p.fadeInMs}ms ease-out both` : undefined,
    WebkitFontSmoothing: 'antialiased',
  };

  const children = texts.map((text, j) => {
    const state = j < k ? 'spoken' : j === k ? 'active' : 'upcoming';
    return (
      <span key={line.words[j].id}>
        {j > 0 ? ' ' : null}
        <WordSpan text={text} state={state} preset={p} m={m} progress={karaokeProgress(line, j, t)} />
      </span>
    );
  });

  if (p.lineBox) {
    const b = p.lineBox;
    // Pixel sizes below follow the ASS file, where borders and boxes do not shrink with s.
    const blur = Math.max(1, b.radiusEm * m.fontSize * 0.4);
    const bg = cssColor(b.color, b.opacity);
    return (
      <div style={wrap}>
        <span
          style={{
            display: 'inline-block',
            padding: `${b.padYEm * m.fontSize}px ${b.padXEm * m.fontSize}px`,
            borderRadius: b.radiusEm * m.fontSize,
            background: bg,
            boxShadow: `0 0 ${blur}px ${bg}`,
          }}
        >
          {children}
        </span>
      </div>
    );
  }
  return <div style={wrap}>{children}</div>;
}

type WordState = 'spoken' | 'active' | 'upcoming';

function WordSpan(props: {
  text: string;
  state: WordState;
  preset: CaptionPreset;
  m: CaptionMetrics;
  progress: number;
}) {
  const { text, state, preset: p, m, progress } = props;
  const active = state === 'active';
  const opacity = state === 'upcoming' ? p.upcomingOpacity : 1;
  const fs = m.fontSize; // ASS font size in px: borders, shadows and boxes are sized from it

  const shadows: string[] = [];
  if (p.glow) {
    const g = p.glow;
    const c = cssColor(active ? g.activeColor : g.color, g.opacity * (active ? 1 : 0.8));
    const r = g.blurEm * fs * BLUR_TO_CSS;
    shadows.push(`0 0 ${r * 0.5}px ${c}`, `0 0 ${r}px ${c}`, `0 0 ${r * 1.8}px ${c}`);
  }
  if (p.shadow.opacity > 0) {
    const blur = p.shadow.blurEm * fs * BLUR_TO_CSS + (p.shadow.spreadEm ?? 0) * fs;
    shadows.push(`${m.shadowX}px ${m.shadowY}px ${blur}px ${cssColor(p.colors.shadow, p.shadow.opacity)}`);
  }

  const color = active ? p.colors.active : state === 'spoken' ? (p.colors.spoken ?? p.colors.text) : p.colors.text;
  const scale = active ? p.activeScale : 1;
  const outlineColor = p.glow && active ? p.glow.activeColor : p.colors.outline;

  // libass reflows the line around a scaled word; a CSS transform does not, so add the
  // estimated extra width as margin (transitioned with the scale).
  const grow = scale > 1 ? ((scale - 1) * text.length * p.charWidthEm * fs) / 2 : 0;
  const ms = Math.max(p.popMs, 1);

  const base: CSSProperties = {
    display: 'inline-block',
    position: 'relative',
    whiteSpace: 'pre',
    opacity,
    transform: `scale(${scale})`,
    transformOrigin: '50% 85%',
    marginLeft: grow,
    marginRight: grow,
    transition: `transform ${ms}ms ${POP_EASE}, margin ${ms}ms ${POP_EASE}, opacity 120ms linear, color 60ms linear`,
    color: cssColor(p.animation === 'karaoke' ? p.colors.text : color),
    textShadow: shadows.length ? shadows.join(', ') : undefined,
    // ASS \bord grows outward; a centred CSS stroke of twice the width painted under the fill matches it.
    ...(p.outlineEm > 0 ? { WebkitTextStroke: `${p.outlineEm * fs * 2}px ${cssColor(outlineColor)}`, paintOrder: 'stroke fill' } : {}),
  };

  if (p.animation === 'karaoke') {
    return (
      <span style={base}>
        {text}
        <span
          style={{
            position: 'absolute',
            inset: 0,
            color: cssColor(p.colors.active),
            clipPath: `inset(-20% ${(1 - progress) * 100}% -20% -5%)`,
            textShadow: 'none',
          }}
        >
          {text}
        </span>
      </span>
    );
  }

  if (p.box) {
    const b = p.box;
    const padX = b.padXEm * fs;
    // libass draws the box around the font cell plus padding; the span's line box is that cell.
    const padY = b.padYEm * fs;
    return (
      <span style={base}>
        <span
          style={{
            position: 'absolute',
            left: -padX,
            right: -padX,
            top: -padY,
            bottom: -padY,
            borderRadius: b.radiusEm * fs,
            background: cssColor(b.color, b.opacity),
            zIndex: -1,
            opacity: active ? 1 : 0,
            transform: active ? 'scale(1)' : 'scale(0.85)',
            transition: `transform ${p.popMs}ms ${POP_EASE}, opacity 60ms linear`,
          }}
        />
        {text}
      </span>
    );
  }

  return <span style={base}>{text}</span>;
}

/** Fill fraction (0..1) of word j for karaoke at time t. */
function karaokeProgress(line: CaptionLine, j: number, t: number): number {
  const w = line.words[j];
  if (t <= w.start) return 0;
  if (t >= w.end || w.end <= w.start) return 1;
  return (t - w.start) / (w.end - w.start);
}
