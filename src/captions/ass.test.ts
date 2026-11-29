import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CaptionSettings, Word } from '../types.ts';
import { assColor, assStyleColor, assTime, buildAss, escapeAssText } from './ass.ts';
import { CAPTION_PRESETS, captionMetrics } from './presets.ts';
import { buildSrt } from './srt.ts';
import { buildVtt } from './vtt.ts';

const texts = "So here's the {thing} nobody tells you about editing. Um, you can cut whole sentences back\\slash by deleting words. It's that simple!".split(' ');
const words: Word[] = texts.map((text, i) => ({
  id: `w_${i}`,
  text,
  start: 0.5 + i * 0.4,
  end: 0.5 + i * 0.4 + 0.3,
  deleted: text === 'Um,' || text === 'whole',
  kind: text === 'Um,' ? 'filler' : 'word',
}));

test('escapeAssText escapes braces, backslashes and newlines', () => {
  assert.equal(escapeAssText('{x}'), '\\{x\\}');
  assert.equal(escapeAssText('a\nb'), 'a\\Nb');
  assert.equal(escapeAssText('a\\Nb'), 'a\\\u2060Nb'); // a literal "\N" must not become a line break
  assert.equal(escapeAssText('plain'), 'plain');
});

test('colour and time helpers', () => {
  assert.equal(assColor('#112233'), '&H332211&');
  assert.equal(assStyleColor('#112233', 0.5), '&H80332211');
  assert.equal(assStyleColor('#FFFFFF'), '&H00FFFFFF');
  assert.equal(assTime(0), '0:00:00.00');
  assert.equal(assTime(3723.456), '1:02:03.46');
});

/** Minimal ASS parser: sections, Format/Style/Dialogue field counts and override-block balance. */
function parseAss(ass: string) {
  const sections = new Map<string, string[]>();
  let cur = '';
  for (const raw of ass.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = /^\[(.+)\]$/.exec(line);
    if (m) {
      cur = m[1];
      sections.set(cur, []);
    } else if (line && !line.startsWith(';')) sections.get(cur)?.push(line);
  }
  return sections;
}

const positions: CaptionSettings['position'][] = ['bottom', 'middle', 'top'];
const videos = [
  { width: 1080, height: 1920 },
  { width: 1920, height: 1080 },
  { width: 1080, height: 1080 },
];

test('buildAss output is well-formed for every preset, frame, position and time base', () => {
  for (const preset of CAPTION_PRESETS) {
    for (const video of videos) {
      for (const position of positions) {
        for (const timeBase of ['output', 'media'] as const) {
          const settings: CaptionSettings = { enabled: true, styleId: preset.id, wordsPerLine: 3, position };
          const ass = buildAss({ words, settings, video, timeBase });
          const s = parseAss(ass);
          assert.ok(s.has('Script Info') && s.has('V4+ Styles') && s.has('Events'), 'sections');
          const info = s.get('Script Info')!;
          assert.ok(info.includes('ScriptType: v4.00+'));
          assert.ok(info.includes(`PlayResX: ${video.width}`) && info.includes(`PlayResY: ${video.height}`));

          const styleFmt = s.get('V4+ Styles')!.find((l) => l.startsWith('Format:'))!;
          const nStyle = styleFmt.split(',').length;
          assert.equal(nStyle, 23);
          const styles = s.get('V4+ Styles')!.filter((l) => l.startsWith('Style:'));
          assert.ok(styles.length >= 1);
          const styleNames = new Set<string>();
          for (const st of styles) {
            const f = st.slice(6).split(',');
            assert.equal(f.length, nStyle, st);
            assert.ok(/^&H[0-9A-F]{8}$/.test(f[3]) && /^&H[0-9A-F]{8}$/.test(f[6]), st);
            assert.equal(f[18], position === 'top' ? '8' : position === 'middle' ? '5' : '2');
            styleNames.add(f[0].trim());
          }

          const ev = s.get('Events')!;
          assert.equal(ev[0], 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
          const dialogues = ev.filter((l) => l.startsWith('Dialogue:'));
          assert.ok(dialogues.length > 0, `${preset.id}: no dialogue`);
          let maxEnd = 0;
          for (const d of dialogues) {
            const parts = d.slice('Dialogue: '.length).split(',');
            assert.ok(parts.length >= 10, d);
            const [layer, start, end, style] = parts;
            const text = parts.slice(9).join(',');
            assert.match(layer, /^\d+$/);
            assert.match(start, /^\d:\d\d:\d\d\.\d\d$/);
            assert.match(end, /^\d:\d\d:\d\d\.\d\d$/);
            const toS = (t: string) => {
              const [h, m, sec] = t.split(':');
              return +h * 3600 + +m * 60 + +sec;
            };
            assert.ok(toS(end) > toS(start), d);
            maxEnd = Math.max(maxEnd, toS(end));
            assert.ok(styleNames.has(style), `unknown style ${style}`);
            // Override blocks balanced; escaped braces do not count.
            const unescaped = text.replace(/\\[{}]/g, '');
            let depth = 0;
            for (const ch of unescaped) {
              if (ch === '{') depth++;
              if (ch === '}') depth--;
              assert.ok(depth === 0 || depth === 1, `nested or unbalanced braces: ${d}`);
            }
            assert.equal(depth, 0, d);
            assert.ok(!/[\r\n]/.test(text));
          }
          // The cut words never appear; the escaped literal text does.
          const allText = dialogues.join('\n');
          assert.ok(!/\bUm\b|\bUM\b/.test(allText));
          assert.ok(!/\bwhole\b|\bWHOLE\b/.test(allText));
          assert.ok(allText.includes('\\{') && allText.includes('\\}'));
          // Output time base is shorter than media time (two words cut).
          const last = words[words.length - 1].end;
          if (timeBase === 'output') assert.ok(maxEnd < last, `${preset.id}: output timeline not shortened`);
        }
      }
    }
  }
});

test('buildAss: karaoke uses \\kf, pop uses \\t scale, box uses BorderStyle 3, neon uses \\blur', () => {
  const v = { width: 1080, height: 1920 };
  const mk = (styleId: string) => buildAss({ words, settings: { enabled: true, styleId, wordsPerLine: 3, position: 'bottom' }, video: v, timeBase: 'output' });
  assert.match(mk('karaoke'), /\\kf\d+/);
  assert.match(mk('pop'), /\\t\(0,\d+,\\fscx\d+/);
  assert.match(mk('box'), /^Style: Cutword-box-box,.*,3,/m);
  assert.match(mk('neon'), /\\blur\d/);
  assert.match(mk('minimal'), /\\1a&H8C&/); // upcoming words dimmed
});

test('buildAss with captions disabled has no events', () => {
  const ass = buildAss({ words, settings: { enabled: false, styleId: 'pop', wordsPerLine: 3, position: 'bottom' }, video: { width: 1920, height: 1080 }, timeBase: 'output' });
  assert.ok(!ass.includes('Dialogue:'));
  assert.ok(ass.includes('[Events]'));
});

test('captionMetrics keeps captions inside the safe area for every preset', () => {
  for (const preset of CAPTION_PRESETS) {
    for (const v of videos) {
      const m = captionMetrics(preset, v, 'bottom');
      assert.ok(m.fontSize > v.height * 0.02 && m.fontSize < v.height * 0.12, `${preset.id} size ${m.fontSize}`);
      assert.ok(m.marginV + m.fontSize * 1.5 < v.height / 2);
      assert.ok(m.maxChars >= 6, `${preset.id} maxChars ${m.maxChars}`);
    }
  }
});

test('buildSrt / buildVtt', () => {
  const srt = buildSrt(words);
  const blocks = srt.trim().split(/\n\n/);
  assert.ok(blocks.length >= 2);
  blocks.forEach((b, i) => {
    const [idx, times, text] = b.split('\n');
    assert.equal(idx, String(i + 1));
    assert.match(times, /^\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}$/);
    assert.ok(text.length > 0);
  });
  assert.ok(!srt.includes('Um,') && !srt.includes('whole'));
  const vtt = buildVtt(words);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.match(vtt, /\d\d:\d\d:\d\d\.\d{3} --> \d\d:\d\d:\d\d\.\d{3}/);
  assert.ok(vtt.includes('{thing}'));
});
