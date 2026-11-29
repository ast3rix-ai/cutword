// Visual check for the captions engine: builds an .ass per preset from a fixed word list,
// burns it with ffmpeg (libass) onto 9:16 and 16:9 test backgrounds and writes contact sheets
// (4 moments per sheet) plus one full-resolution frame per preset into tests/captions/out/.
//
//   node tests/captions/render-samples.ts            # all presets
//   node tests/captions/render-samples.ts pop neon   # some presets
//
// Requires ffmpeg with libass on PATH.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CaptionSettings, Word } from '../../src/types.ts';
import { buildAss } from '../../src/captions/ass.ts';
import { captionTimeline } from '../../src/captions/group.ts';
import { CAPTION_PRESETS, captionMetrics } from '../../src/captions/presets.ts';
import { buildSrt } from '../../src/captions/srt.ts';
import { buildVtt } from '../../src/captions/vtt.ts';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'out');
mkdirSync(outDir, { recursive: true });

// A fixed transcript: 3 sentences, one deleted filler and one deleted word (two cuts).
const script: [string, number, number, Partial<Word>?][] = [];
let t = 0.4;
const say = (text: string, dur = 0.32, gap = 0.06, extra?: Partial<Word>) => {
  script.push([text, t, t + dur, extra]);
  t += dur + gap;
};
say("So", 0.22);
say("here's", 0.28);
say('the', 0.16);
say('thing', 0.34);
say('nobody', 0.38);
say('tells', 0.3);
say('you', 0.2);
say('about', 0.3);
say('editing.', 0.5, 0.45);
say('Um,', 0.4, 0.2, { kind: 'filler', deleted: true });
say('you', 0.18);
say('can', 0.2);
say('cut', 0.3);
say('whole', 0.3, 0.06, { deleted: true });
say('sentences', 0.5);
say('just', 0.24);
say('by', 0.16);
say('deleting', 0.42);
say('words.', 0.5, 0.5);
say("It's", 0.22);
say('that', 0.24);
say('{simple}!', 0.6);

const words: Word[] = script.map(([text, start, end, extra], i) => ({
  id: `w_${String(i).padStart(6, '0')}`,
  text,
  start: round(start),
  end: round(end),
  deleted: false,
  kind: 'word',
  ...extra,
}));

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

// Backgrounds: 9:16 ramps from near-black (left) to near-white (right) so every caption is
// checked on dark and light footage at once; 16:9 is the busy testsrc2 pattern; 1:1 is a
// dark-to-mid vertical ramp.
const ramp = (w: number, h: number, axis: 'X' | 'Y', lo: number, hi: number) =>
  `color=c=black:s=${w}x${h}:d=12:r=25,format=rgb24,geq=r='${lo}+${axis}/${axis === 'X' ? 'W' : 'H'}*${hi - lo}':g='${lo + 4}+${axis}/${axis === 'X' ? 'W' : 'H'}*${hi - lo - 10}':b='${lo + 10}+${axis}/${axis === 'X' ? 'W' : 'H'}*${hi - lo - 25}'`;
const frames = [
  { name: '9x16', width: 1080, height: 1920, bg: ramp(1080, 1920, 'X', 12, 240) },
  { name: '16x9', width: 1920, height: 1080, bg: 'testsrc2=s=1920x1080:d=12:r=25' },
  { name: '1x1', width: 1080, height: 1080, bg: ramp(1080, 1080, 'Y', 10, 150) },
];

const only = process.argv.slice(2);
const presets = CAPTION_PRESETS.filter((p) => only.length === 0 || only.includes(p.id));

for (const preset of presets) {
  for (const frame of frames) {
    const settings: CaptionSettings = { enabled: true, styleId: preset.id, wordsPerLine: 3, position: 'bottom' };
    const ass = buildAss({ words, settings, video: frame, timeBase: 'output' });
    const assName = `${preset.id}_${frame.name}.ass`;
    writeFileSync(join(outDir, assName), ass, 'utf8');

    // Pick 4 moments: line 1 just after its first word starts (pop in flight), line 1 last
    // word, line 3 second word (after the first cut), last line last word.
    const maxChars = captionMetrics(preset, frame, 'bottom').maxChars;
    const lines = captionTimeline(words, { wordsPerLine: 3, maxChars, timeBase: 'output' });
    const mid = (w: { start: number; end: number }) => (w.start + w.end) / 2;
    const L = (i: number) => lines[Math.min(i, lines.length - 1)];
    const times = [
      L(0).words[0].start + 0.07,
      mid(L(0).words[L(0).words.length - 1]),
      mid(L(3).words[Math.min(1, L(3).words.length - 1)]),
      mid(L(lines.length - 1).words[L(lines.length - 1).words.length - 1]),
    ];
    const fps = 25;
    const sel = times.map((s) => `eq(n\\,${Math.round(s * fps)})`).join('+');
    const sheet = `${preset.id}_${frame.name}_sheet.png`;
    const scale = frame.width > frame.height ? 0.3 : 0.4;
    run([
      '-f', 'lavfi', '-i', frame.bg,
      '-vf', `subtitles=${assName},select='${sel}',scale=iw*${scale}:-1,tile=${frame.width > frame.height ? '2x2' : '4x1'}:padding=8:color=white`,
      '-frames:v', '1', '-fps_mode', 'passthrough', sheet,
    ]);
    // One full-resolution frame (second moment) for detail.
    run([
      '-f', 'lavfi', '-i', frame.bg,
      '-vf', `subtitles=${assName},select='eq(n\\,${Math.round(times[2] * fps)})'`,
      '-frames:v', '1', '-fps_mode', 'passthrough', `${preset.id}_${frame.name}_full.png`,
    ]);
    console.log(`${preset.id} ${frame.name}: ${sheet} @ ${times.map((x) => x.toFixed(2)).join(', ')}s`);
  }
}

writeFileSync(join(outDir, 'sample.srt'), buildSrt(words), 'utf8');
writeFileSync(join(outDir, 'sample.vtt'), buildVtt(words), 'utf8');

function run(args: string[]) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: outDir, encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(r.stderr);
    throw new Error(`ffmpeg failed: ${args.join(' ')}`);
  }
}
