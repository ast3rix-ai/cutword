// Export orchestration in the UI: cut list from keepRanges, captions .ass from buildAss (output
// time, output frame size), then the Rust export command; SRT/VTT written from the captions engine.
import type { CaptionSettings, ExportAspect, KeepRange, Word } from '../types.ts';
import { buildAss } from '../captions/ass.ts';
import { buildSrt } from '../captions/srt.ts';
import { buildVtt } from '../captions/vtt.ts';
import { backend, pickSave, stripExt, type ExportResult, type MediaInfo } from '../lib/backend.ts';
import { outputSize } from '../lib/timeline.ts';

export interface ExportJob {
  mediaPath: string;
  info: MediaInfo;
  words: Word[];
  ranges: KeepRange[];
  aspect: ExportAspect;
  captions: CaptionSettings;
}

export async function exportMp4(job: ExportJob): Promise<ExportResult | null> {
  const suffix = job.aspect === 'source' ? '' : `-${job.aspect.replace(':', 'x')}`;
  const out = await pickSave(`${stripExt(job.mediaPath)}-cut${suffix}.mp4`, 'MP4 video', 'mp4');
  if (!out) return null;
  let assPath: string | null = null;
  if (job.captions.enabled && job.info.hasVideo && job.info.width && job.info.height) {
    const video = outputSize(job.info.width, job.info.height, job.aspect);
    const ass = buildAss({ words: job.words, settings: job.captions, video, timeBase: 'output', ranges: job.ranges });
    assPath = await backend.scratchPath('captions.ass');
    await backend.writeText(assPath, ass);
  }
  return backend.exportVideo({
    input: job.mediaPath,
    output: out,
    ranges: job.ranges,
    aspect: job.aspect,
    assPath,
    preferNvenc: true,
  });
}

export async function exportSubtitles(job: ExportJob, kind: 'srt' | 'vtt'): Promise<string | null> {
  const out = await pickSave(`${stripExt(job.mediaPath)}-cut.${kind}`, kind.toUpperCase() + ' subtitles', kind);
  if (!out) return null;
  const text = kind === 'srt' ? buildSrt(job.words, { ranges: job.ranges }) : buildVtt(job.words, { ranges: job.ranges });
  await backend.writeText(out, text);
  return out;
}
