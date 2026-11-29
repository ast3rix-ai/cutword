// Shared data contract. Every module imports from here; change it only with the spec (SPEC.md).

export type WordKind = 'word' | 'filler' | 'silence';

export interface Word {
  id: string;
  text: string;
  start: number; // seconds, media time
  end: number; // seconds, media time
  confidence?: number;
  deleted: boolean;
  kind: WordKind;
  speaker?: string;
}

export interface Transcript {
  language: string;
  words: Word[];
  mediaDuration: number;
}

export interface KeepRange {
  start: number;
  end: number;
}

export type CaptionPosition = 'bottom' | 'middle' | 'top';
export type ExportAspect = 'source' | '9:16' | '1:1' | '16:9';

export interface CaptionSettings {
  enabled: boolean;
  styleId: string;
  wordsPerLine: number;
  position: CaptionPosition;
}

export interface Project {
  version: 1;
  mediaPath: string;
  transcript: Transcript;
  captions: CaptionSettings;
  export: { format: 'mp4'; aspect: ExportAspect };
}
