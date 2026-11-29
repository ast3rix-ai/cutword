// Render SVGs (or pages) to PNG at chosen animation times through headless Chrome + CDP.
// Usage: node assets/_build/render.mjs jobs.json
// jobs.json: [{ "file": "assets/hero.svg", "times": [0, 2.5], "out": "assets/_renders/hero", "scale": 1 }]
// Needs a local Chrome or Edge; no npm packages (Node 22 has a global WebSocket).
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const candidates = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].filter(Boolean);
const chrome = candidates.find((p) => existsSync(p));
if (!chrome) throw new Error('No Chrome/Edge found; set CHROME=path');

const jobs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const port = 9333 + Math.floor(Math.random() * 400);
const proc = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars',
  '--force-color-profile=srgb', `--user-data-dir=${resolve(tmpdir(), 'cutword-render-' + port)}`, 'about:blank'],
  { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); break; }
  } catch { /* not up yet */ }
  await sleep(200);
}
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
const events = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else events.push(m);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

await send('Page.enable');
for (const job of jobs) {
  const file = resolve(job.file);
  const src = readFileSync(file, 'utf8');
  let w = job.width, h = job.height;
  if (!w) {
    const m = src.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    w = Math.ceil(+m[1]); h = Math.ceil(+m[2]);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: job.scale || 1, mobile: false });
  if (job.colorScheme) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: job.colorScheme }] });
  await send('Page.navigate', { url: pathToFileURL(file).href });
  await sleep(job.wait || 700);
  if (job.fullPage) {
    // pages: grow the viewport to the whole document, let reveals settle, then shoot
    const r = await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true });
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: r.result.result.value, deviceScaleFactor: job.scale || 1, mobile: w < 600 });
    await sleep(1600);
  }
  for (const t of job.times || [null]) {
    if (t !== null) {
      await send('Runtime.evaluate', {
        expression: `(async()=>{document.getAnimations().forEach(a=>{a.pause();a.currentTime=${t * 1000};});
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`,
        awaitPromise: true,
      });
    }
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const out = t === null ? `${job.out}.png` : `${job.out}_t${String(t).replace('.', '_')}.png`;
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
    console.log('wrote', out);
  }
}
ws.close();
proc.kill();
process.exit(0);
