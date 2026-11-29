// Public API of the Cutword captions engine.

export { keepRanges, mediaToOutputTime, outputToMediaTime, outputDuration, nextKeptTime, rangeIndexAt, sortWords } from './timing.ts';
export {
  groupWords,
  captionTimeline,
  lineAt,
  activeWordIndex,
  type CaptionLine,
  type CaptionWord,
  type GroupOptions,
  type TimelineOptions,
  type TimeBase,
} from './group.ts';
export {
  CAPTION_PRESETS,
  DEFAULT_PRESET_ID,
  getPreset,
  displayText,
  captionMetrics,
  frameShape,
  cssColor,
  type CaptionPreset,
  type CaptionAnimation,
  type CaptionMetrics,
  type VideoSize,
  type HexColor,
} from './presets.ts';
export { buildAss, escapeAssText, assColor, assStyleColor, assAlpha, assTime, lineFitScale, type BuildAssOptions } from './ass.ts';
export { buildSrt, clockTime, plainCues, type PlainSubtitleOptions } from './srt.ts';
export { buildVtt, escapeVttText } from './vtt.ts';
export { CaptionOverlay, type CaptionOverlayProps, type VideoBox } from './CaptionOverlay.tsx';
