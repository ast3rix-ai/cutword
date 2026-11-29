// Caption presets: one data object per look. The same data drives the burned-in ASS subtitles
// (ass.ts) and the live HTML preview (CaptionOverlay.tsx), so both render the same design.
//
// Fonts: every preset uses a font that ships with both Windows 10/11 and macOS (Arial, Arial
// Black, Impact, Trebuchet MS), so libass finds it through the system font list with no
// bundling. `bundledAlternative` names an open font (SIL OFL) the app could bundle later for a
// more modern look; pass its folder to ffmpeg's subtitles filter with `fontsdir=` when you do.

import type { CaptionPosition } from '../types.ts';

export type CaptionAnimation =
  | 'pop' // active word scales up with overshoot and takes the accent colour
  | 'karaoke' // whole line visible, the active word fills with colour left-to-right
  | 'highlight' // active word recoloured and slightly enlarged, no overshoot
  | 'reveal' // upcoming words dimmed, words light up as they are spoken
  | 'glow' // neon: blurred glow layer under crisp text, active word glows in a second colour
  | 'box' // active word sits on a rounded coloured box
  | 'color'; // active word recoloured only

export type HexColor = `#${string}`;

export interface CaptionPreset {
  id: string;
  name: string;
  description: string;
  animation: CaptionAnimation;
  font: {
    /** Family name as libass / the OS sees it. */
    family: string;
    /** CSS font-family stack for the preview. */
    cssStack: string;
    /** CSS weight; ASS uses Bold=-1 when >= 600 and the family is not already a heavy cut. */
    weight: number;
    /** Set the ASS Bold flag (false for families that are bold by design, e.g. Arial Black, Impact). */
    assBold: boolean;
    /**
     * (winAscent + winDescent) / unitsPerEm of the font. libass sizes text so this cell equals
     * the ASS font size, while CSS sizes the em; CSS font-size = ASS size / cellEm.
     */
    cellEm: number;
    bundledAlternative?: string;
  };
  /** ASS font size (font cell height) as a fraction of sqrt(videoWidth * videoHeight); see captionMetrics. */
  sizeRel: number;
  /** Average advance per character as a fraction of the ASS font size; keeps lines on one row (maxChars). */
  charWidthEm: number;
  uppercase: boolean;
  /** Drop trailing . , ; : from words (creator style). ? and ! are kept. */
  stripPunctuation: boolean;
  /** Letter spacing in em. */
  letterSpacingEm: number;
  colors: {
    text: HexColor;
    active: HexColor;
    /** Colour of words spoken earlier in the line; defaults to text. */
    spoken?: HexColor;
    outline: HexColor;
    shadow: HexColor;
  };
  /** Opacity (0..1) of words not yet spoken. */
  upcomingOpacity: number;
  /** Outline thickness as a fraction of the font size (0 = none). */
  outlineEm: number;
  shadow: { xEm: number; yEm: number; blurEm: number; opacity: number; /** Extra border (em) on the blurred shadow layer: a soft dark halo. */ spreadEm?: number };
  /** Scale of the active word (1 = none). */
  activeScale: number;
  /** Duration of the active-word pop (ms); the peak overshoots activeScale by `overshoot`. */
  popMs: number;
  overshoot: number;
  /** Line entrance fade (ms). */
  fadeInMs: number;
  /** Rounded box behind the active word ('box') or the whole line (lineBox). */
  box?: { color: HexColor; opacity: number; padXEm: number; padYEm: number; radiusEm: number };
  lineBox?: { color: HexColor; opacity: number; padXEm: number; padYEm: number; radiusEm: number };
  glow?: { color: HexColor; activeColor: HexColor; widthEm: number; blurEm: number; opacity: number };
}

export const CAPTION_PRESETS: readonly CaptionPreset[] = [
  {
    id: 'pop',
    name: 'Pop',
    description: 'Word-by-word pop: heavy uppercase, the spoken word bounces up in green.',
    animation: 'pop',
    font: {
      family: 'Arial Black',
      cssStack: '"Arial Black", "Arial Bold", Gadget, sans-serif',
      weight: 900,
      assBold: false,
      cellEm: 1.41,
      bundledAlternative: 'Montserrat Black (OFL)',
    },
    sizeRel: 0.078,
    charWidthEm: 0.52,
    uppercase: true,
    stripPunctuation: true,
    letterSpacingEm: 0,
    colors: { text: '#FFFFFF', active: '#3DF56F', outline: '#000000', shadow: '#000000' },
    upcomingOpacity: 1,
    outlineEm: 0.1,
    shadow: { xEm: 0, yEm: 0.06, blurEm: 0.06, opacity: 0.6 },
    activeScale: 1.16,
    popMs: 170,
    overshoot: 0.1,
    fadeInMs: 70,
  },
  {
    id: 'karaoke',
    name: 'Karaoke',
    description: 'Whole line on screen, each word fills with yellow as it is spoken.',
    animation: 'karaoke',
    font: {
      family: 'Arial Black',
      cssStack: '"Arial Black", "Arial Bold", Gadget, sans-serif',
      weight: 900,
      assBold: false,
      cellEm: 1.41,
      bundledAlternative: 'Montserrat ExtraBold (OFL)',
    },
    sizeRel: 0.066,
    charWidthEm: 0.5,
    uppercase: false,
    stripPunctuation: false,
    letterSpacingEm: 0,
    colors: { text: '#FFFFFF', active: '#FFD60A', outline: '#000000', shadow: '#000000' },
    upcomingOpacity: 1,
    outlineEm: 0.09,
    shadow: { xEm: 0, yEm: 0.05, blurEm: 0.05, opacity: 0.55 },
    activeScale: 1,
    popMs: 0,
    overshoot: 0,
    fadeInMs: 90,
  },
  {
    id: 'bold',
    name: 'Bold Impact',
    description: 'Big condensed uppercase, thick black outline, hard drop shadow, yellow keyword.',
    animation: 'highlight',
    font: {
      family: 'Impact',
      cssStack: 'Impact, "Haettenschweiler", "Arial Narrow Bold", sans-serif',
      weight: 400,
      assBold: false,
      cellEm: 1.22,
      bundledAlternative: 'Anton (OFL)',
    },
    sizeRel: 0.092,
    charWidthEm: 0.42,
    uppercase: true,
    stripPunctuation: true,
    letterSpacingEm: 0.01,
    colors: { text: '#FFFFFF', active: '#FFE500', outline: '#000000', shadow: '#000000' },
    upcomingOpacity: 1,
    outlineEm: 0.13,
    shadow: { xEm: 0.05, yEm: 0.07, blurEm: 0, opacity: 1 },
    activeScale: 1.1,
    popMs: 110,
    overshoot: 0.04,
    fadeInMs: 0,
  },
  {
    id: 'minimal',
    name: 'Minimal',
    description: 'Clean lower-third: small sentence-case text on a soft dark pill, words light up as spoken.',
    animation: 'reveal',
    font: {
      family: 'Arial',
      cssStack: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
      weight: 700,
      assBold: true,
      cellEm: 1.117,
      bundledAlternative: 'Inter SemiBold (OFL)',
    },
    sizeRel: 0.04,
    charWidthEm: 0.5,
    uppercase: false,
    stripPunctuation: false,
    letterSpacingEm: 0,
    colors: { text: '#FFFFFF', active: '#FFFFFF', outline: '#000000', shadow: '#000000' },
    upcomingOpacity: 0.45,
    outlineEm: 0,
    shadow: { xEm: 0, yEm: 0, blurEm: 0, opacity: 0 },
    activeScale: 1,
    popMs: 0,
    overshoot: 0,
    fadeInMs: 120,
    lineBox: { color: '#0B0B10', opacity: 0.74, padXEm: 0.5, padYEm: 0.22, radiusEm: 0.32 },
  },
  {
    id: 'neon',
    name: 'Neon',
    description: 'Glowing cyan tube lettering; the spoken word flares magenta.',
    animation: 'glow',
    font: {
      family: 'Trebuchet MS',
      cssStack: '"Trebuchet MS", "Segoe UI", sans-serif',
      weight: 700,
      assBold: true,
      cellEm: 1.161,
      bundledAlternative: 'Poppins Bold (OFL)',
    },
    sizeRel: 0.07,
    charWidthEm: 0.55,
    uppercase: true,
    stripPunctuation: true,
    letterSpacingEm: 0.03,
    colors: { text: '#E9FDFF', active: '#FFF2FD', outline: '#00E5FF', shadow: '#00060D' },
    upcomingOpacity: 1,
    outlineEm: 0.03,
    shadow: { xEm: 0, yEm: 0.02, blurEm: 0.15, opacity: 0.55, spreadEm: 0.14 },
    activeScale: 1.08,
    popMs: 150,
    overshoot: 0.05,
    fadeInMs: 120,
    glow: { color: '#00E5FF', activeColor: '#FF2BD6', widthEm: 0.07, blurEm: 0.16, opacity: 0.9 },
  },
  {
    id: 'box',
    name: 'Box Highlight',
    description: 'Heavy uppercase; the spoken word sits on a rounded purple box.',
    animation: 'box',
    font: {
      family: 'Arial Black',
      cssStack: '"Arial Black", "Arial Bold", Gadget, sans-serif',
      weight: 900,
      assBold: false,
      cellEm: 1.41,
      bundledAlternative: 'Montserrat Black (OFL)',
    },
    sizeRel: 0.07,
    charWidthEm: 0.54,
    uppercase: true,
    stripPunctuation: true,
    letterSpacingEm: 0,
    colors: { text: '#FFFFFF', active: '#FFFFFF', outline: '#000000', shadow: '#000000' },
    upcomingOpacity: 1,
    outlineEm: 0.08,
    shadow: { xEm: 0, yEm: 0.05, blurEm: 0.05, opacity: 0.5 },
    activeScale: 1,
    popMs: 120,
    overshoot: 0,
    fadeInMs: 70,
    box: { color: '#7C3AED', opacity: 1, padXEm: 0.2, padYEm: 0.1, radiusEm: 0.2 },
  },
  {
    id: 'clean',
    name: 'Clean',
    description: 'Emoji-free, sentence case, soft shadow; the spoken word turns warm yellow.',
    animation: 'color',
    font: {
      family: 'Arial',
      cssStack: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
      weight: 700,
      assBold: true,
      cellEm: 1.117,
      bundledAlternative: 'Inter Bold (OFL)',
    },
    sizeRel: 0.054,
    charWidthEm: 0.5,
    uppercase: false,
    stripPunctuation: false,
    letterSpacingEm: 0,
    colors: { text: '#FFFFFF', active: '#FFE27A', outline: '#000000', shadow: '#000000' },
    upcomingOpacity: 1,
    outlineEm: 0.06,
    shadow: { xEm: 0, yEm: 0.05, blurEm: 0.1, opacity: 0.9 },
    activeScale: 1,
    popMs: 0,
    overshoot: 0,
    fadeInMs: 90,
  },
];

export const DEFAULT_PRESET_ID = 'pop';

export function getPreset(id: string | undefined): CaptionPreset {
  return CAPTION_PRESETS.find((p) => p.id === id) ?? CAPTION_PRESETS[0];
}

/** Text as rendered by a preset (trim, optional punctuation strip, optional uppercase). */
export function displayText(raw: string, preset: CaptionPreset): string {
  let t = raw.replace(/\s+/g, ' ').trim();
  if (preset.stripPunctuation) {
    const stripped = t.replace(/[.,;:]+$/u, '');
    if (stripped.length > 0) t = stripped;
  }
  return preset.uppercase ? t.toUpperCase() : t;
}

export interface VideoSize {
  width: number;
  height: number;
}

/** Pixel metrics for one preset on one frame size. Used by both ASS and the HTML preview. */
export interface CaptionMetrics {
  fontSize: number;
  outline: number;
  shadowX: number;
  shadowY: number;
  shadowBlur: number;
  /** Horizontal safe margin (each side). */
  marginH: number;
  /** Distance from the bottom (position bottom) or top (position top); 0 for middle. */
  marginV: number;
  maxLineWidth: number;
  /** Characters that fit on one row at the active scale; group.ts uses it to avoid wrapping. */
  maxChars: number;
  letterSpacing: number;
}

export type FrameShape = 'portrait' | 'square' | 'landscape';

export function frameShape(video: VideoSize): FrameShape {
  const r = video.width / Math.max(1, video.height);
  if (r < 0.85) return 'portrait';
  if (r > 1.2) return 'landscape';
  return 'square';
}

/**
 * Size and safe-area rules. Font size scales with sqrt(w*h) so a 9:16 and a 16:9 frame of the
 * same pixel count get the same type size, and a uniformly scaled frame (the preview) scales
 * linearly. Vertical margins keep captions clear of platform UI: on 9:16 the bottom ~20% is
 * covered by TikTok/Reels/Shorts description and buttons, and the top ~12% by the header.
 */
export function captionMetrics(preset: CaptionPreset, video: VideoSize, position: CaptionPosition): CaptionMetrics {
  const { width: w, height: h } = video;
  const shape = frameShape(video);
  const shapeFactor = shape === 'landscape' ? 0.9 : shape === 'square' ? 0.95 : 1;
  const fontSize = preset.sizeRel * Math.sqrt(w * h) * shapeFactor;
  const marginH = w * (shape === 'landscape' ? 0.1 : 0.08);
  const vBottom = shape === 'portrait' ? 0.25 : shape === 'square' ? 0.12 : 0.085;
  const vTop = shape === 'portrait' ? 0.16 : shape === 'square' ? 0.1 : 0.08;
  const marginV = position === 'bottom' ? h * vBottom : position === 'top' ? h * vTop : 0;
  const maxLineWidth = w - 2 * marginH;
  const perChar = fontSize * (preset.charWidthEm + preset.letterSpacingEm) * Math.max(1, preset.activeScale);
  const maxChars = Math.max(4, Math.floor(maxLineWidth / perChar));
  return {
    fontSize,
    outline: preset.outlineEm * fontSize,
    shadowX: preset.shadow.xEm * fontSize,
    shadowY: preset.shadow.yEm * fontSize,
    shadowBlur: preset.shadow.blurEm * fontSize,
    marginH,
    marginV,
    maxLineWidth,
    maxChars,
    letterSpacing: preset.letterSpacingEm * fontSize,
  };
}

/** '#RRGGBB' + opacity → 'rgba(r,g,b,a)' for CSS. */
export function cssColor(hex: HexColor, opacity = 1): string {
  const { r, g, b } = parseHex(hex);
  return opacity >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${round3(opacity)})`;
}

export function parseHex(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Invalid colour ${hex}; expected #RRGGBB`);
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
