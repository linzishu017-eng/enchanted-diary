// Deterministic frame renderer: drives headless Chromium (WebGL via SwiftShader),
// captures each frame and encodes with ffmpeg. Usage:
//   node render.mjs still <frame> [out.png] [--only=id] [--w=1280 --h=720]
//   node render.mjs video <out.mp4> [--workers=4] [--w=1920 --h=1080] [--from=0 --to=N]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : def;
};
const positional = args.filter((a) => !a.startsWith('--'));
const cmd = positional[0];
const W = +opt('w', 1920);
const H = +opt('h', 1080);
const FPS = +opt('fps', 30);
const ONLY = opt('only', '');
const DBG = opt('dbg', '');
const CHROME = process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(ROOT, u === '/' ? 'index.html' : u);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function openPage(browser, port) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.error('[page]', m.text()); });
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:${port}/index.html?w=${W}&h=${H}${ONLY ? `&only=${ONLY}` : ''}${DBG ? `&dbg=${DBG}` : ''}&fps=${FPS}`);
  await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
  return page;
}

async function launch() {
  return chromium.launch({
    executablePath: CHROME,
    args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', '--no-sandbox', '--enable-webgl'],
  });
}

async function grabFrame(page, frame) {
  const b64 = await page.evaluate((f) => { window.renderFrame(f); return window.grab().split(',')[1]; }, frame);
  return Buffer.from(b64, 'base64');
}

if (cmd === 'still') {
  const frame = +positional[1];
  const out = positional[2] || `frame_${String(frame).padStart(5, '0')}.png`;
  const server = await serve();
  const browser = await launch();
  const t0 = Date.now();
  const page = await openPage(browser, server.address().port);
  console.log(`scene ready in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const t1 = Date.now();
  const frames = positional.slice(1).filter((x) => /^\d+$/.test(x)).map(Number);
  const outs = positional.slice(1).filter((x) => !/^\d+$/.test(x));
  if (frames.length <= 1) {
    fs.writeFileSync(out, await grabFrame(page, frame));
  } else {
    const dir = outs[0] || '.';
    fs.mkdirSync(dir, { recursive: true });
    for (const f of frames) fs.writeFileSync(path.join(dir, `f${String(f).padStart(5, '0')}.png`), await grabFrame(page, f));
  }
  console.log(`rendered in ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  await browser.close();
  server.close();
} else if (cmd === 'video') {
  const out = positional[1];
  const workers = +opt('workers', 4);
  const server = await serve();
  const probeBrowser = await launch();
  const probe = await openPage(probeBrowser, server.address().port);
  const info = await probe.evaluate('window.__info');
  await probeBrowser.close();
  const from = +opt('from', 0);
  const to = +opt('to', Math.round(info.TOTAL * FPS));
  const total = to - from;
  const chunkDir = path.join(ROOT, '.chunks');
  fs.mkdirSync(chunkDir, { recursive: true });
  const per = Math.ceil(total / workers);
  console.log(`rendering frames ${from}..${to} (${total}) with ${workers} workers at ${W}x${H}`);
  let done = 0;
  const started = Date.now();
  const runWorker = async (i) => {
    const a = from + i * per;
    const b = Math.min(to, a + per);
    if (a >= b) return null;
    const file = path.join(chunkDir, `chunk_${String(i).padStart(2, '0')}.mp4`);
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', '-g', '30', '-bf', '2', file], { stdio: ['pipe', 'inherit', 'inherit'] });
    const browser = await launch();
    const page = await openPage(browser, server.address().port);
    for (let f = a; f < b; f++) {
      const buf = await grabFrame(page, f);
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      done++;
      if (done % 15 === 0) {
        const el = (Date.now() - started) / 1000;
        console.log(`  ${done}/${total} frames  ${(done / el).toFixed(2)} fps  eta ${(((total - done) / (done / el)) / 60).toFixed(1)} min`);
      }
    }
    ff.stdin.end();
    await new Promise((r) => ff.on('close', r));
    await browser.close();
    return file;
  };
  const files = (await Promise.all(Array.from({ length: workers }, (_, i) => runWorker(i)))).filter(Boolean);
  const list = path.join(chunkDir, 'list.txt');
  fs.writeFileSync(list, files.map((f) => `file '${f}'`).join('\n'));
  await new Promise((resolve, reject) => {
    const cc = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], { stdio: 'inherit' });
    cc.on('close', (code) => (code === 0 ? resolve() : reject(new Error('concat failed'))));
  });
  console.log('wrote', out);
  server.close();
} else {
  console.log('usage: node render.mjs still <frame...> [out] | video <out.mp4>');
}
