#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 4179;
const CDP_PORT = 9229;
const FRAMES_DIR = path.resolve('.demo-frames');
const OUT_MP4 = path.resolve('sector-drift-demo.mp4');
const DURATION_MS = 20_000;

fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForUrl(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const vite = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'ignore',
});

let chrome;
try {
  await waitForUrl(`http://127.0.0.1:${PORT}/`);
  chrome = spawn(
    'chromium',
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      '--window-size=1280,860',
      '--ozone-platform=headless',
      '--use-gl=angle',
      '--use-angle=gl-egl',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
      '--no-sandbox',
      `http://127.0.0.1:${PORT}/?demo=1`,
    ],
    { stdio: 'ignore' },
  );

  const listRes = await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') ?? targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) throw new Error('No CDP page target found');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let seq = 1;
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = seq++;
      const onMsg = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id === id) {
          ws.removeEventListener('message', onMsg);
          resolve(msg.result);
        }
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await sleep(1200);

  let frameIdx = 0;
  const t0 = Date.now();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Page.screencastFrame') {
      const { data, sessionId } = msg.params;
      const fname = path.join(FRAMES_DIR, `frame_${String(frameIdx++).padStart(5, '0')}.jpg`);
      fs.writeFileSync(fname, Buffer.from(data, 'base64'));
      ws.send(JSON.stringify({ id: seq++, method: 'Page.screencastFrameAck', params: { sessionId } }));
    }
  });

  await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1280, maxHeight: 720 });
  await sleep(DURATION_MS);
  await send('Page.stopScreencast');
  ws.close();

  const elapsedSec = Math.max(1, (Date.now() - t0) / 1000);
  console.log(`Captured ${frameIdx} frames in ${elapsedSec.toFixed(1)}s`);
  if (frameIdx < 15) throw new Error(`Too few frames captured (${frameIdx})`);

  const fps = Math.max(12, Math.min(30, Math.round(frameIdx / elapsedSec)));
  await new Promise((resolve, reject) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-y',
        '-framerate',
        String(fps),
        '-i',
        path.join(FRAMES_DIR, 'frame_%05d.jpg'),
        '-vf',
        'scale=1280:-2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        '18',
        '-movflags',
        '+faststart',
        OUT_MP4,
      ],
      { stdio: 'inherit' },
    );
    ff.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

  const stat = fs.statSync(OUT_MP4);
  console.log(`Encoded X-ready demo video: ${OUT_MP4} (${(stat.size / 1024 / 1024).toFixed(2)} MB, ${fps} fps)`);
} finally {
  chrome?.kill('SIGTERM');
  vite.kill('SIGTERM');
  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
}
