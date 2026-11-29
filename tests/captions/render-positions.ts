// Visual check of positions (top / middle / bottom) and of an over-long single word that must
// shrink to fit, on a 9:16 frame. Output: tests/captions/out/positions_9x16.png
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Word } from '../../src/types.ts';
import { buildAss } from '../../src/captions/ass.ts';

const outDir = join(dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(outDir, { recursive: true });
const words: Word[] = ['Supercalifragilisticexpialidocious', 'is', 'long'].map((text, i) => ({
  id: `w${i}`, text, start: 0.2 + i * 0.8, end: 0.9 + i * 0.8, deleted: false, kind: 'word',
}));
const files: string[] = [];
for (const [styleId, position] of [['pop', 'top'], ['bold', 'middle'], ['box', 'bottom']] as const) {
  const name = `pos_${styleId}_${position}.ass`;
  writeFileSync(join(outDir, name), buildAss({ words, settings: { enabled: true, styleId, wordsPerLine: 3, position }, video: { width: 1080, height: 1920 }, timeBase: 'media' }));
  files.push(name);
}
const vf = files.map((f) => `subtitles=${f}`).join(',');
const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2a3340:s=1080x1920:d=3:r=25', '-vf', `${vf},select='eq(n\,12)',scale=540:-1`, '-frames:v', '1', 'positions_9x16.png'], { cwd: outDir, encoding: 'utf8' });
if (r.status !== 0) throw new Error(r.stderr);
console.log('wrote', join(outDir, 'positions_9x16.png'));
