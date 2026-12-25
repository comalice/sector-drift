#!/usr/bin/env node
/**
 * Fast headless Chromium WebGL screenshot helper for Sector Drift labs.
 * Usage: node scripts/snap.mjs "<url>" "<out.png>" [width] [height] [waitMs]
 */
import { spawn } from 'child_process';
import http from 'http';
import fs from 'fs';

const url = process.argv[2] || 'http://127.0.0.1:5173/sphere-planet.html?once=1';
const outPath = process.argv[3] || '/tmp/planet_shots/snap.png';
const width = Number(process.argv[4] || 960);
const height = Number(process.argv[5] || 540);
const waitMs = Number(process.argv[6] || 3000);
const port = 9300 + Math.floor(Math.random() * 600);

const chrome = spawn('/usr/bin/chromium', [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu-sandbox',
  '--disable-dev-shm-usage',
  `--remote-debugging-port=${port}`,
  `--window-size=${width},${height}`,
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--enable-unsafe-swiftshader',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  url,
], { stdio: 'ignore' });

const getJson = (u) => new Promise((res, rej) => {
  http.get(u, (r) => {
    let d = '';
    r.on('data', (c) => (d += c));
    r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
  }).on('error', rej);
});

const killTimer = setTimeout(() => {
  console.error('snap.mjs timeout');
  chrome.kill('SIGKILL');
  process.exit(1);
}, 55000);

(async () => {
  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const list = await getJson(`http://127.0.0.1:${port}/json`);
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
  }
  if (!wsUrl) throw new Error('No CDP WebSocket found');

  console.log('1. CDP found:', wsUrl);
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  console.log('2. WS open, waiting', waitMs, 'ms');

  let id = 1;
  const send = (method, params = {}) => new Promise((res, rej) => {
    const myId = id++;
    const onMsg = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === myId) {
        ws.removeEventListener('message', onMsg);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });

  await send('Runtime.enable');
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') console.error('PAGE EXCEPTION:', JSON.stringify(m.params?.exceptionDetails));
    if (m.method === 'Runtime.consoleAPICalled') {
      console.log(`CONSOLE [${m.params?.type}]:`, m.params.args.map((a) => a.value || a.description).join(' '));
    }
  });
  await new Promise((r) => setTimeout(r, waitMs));
  console.log('3. Evaluating canvas...');
  let b64 = '';
  for (let tries = 0; tries < 25; tries++) {
    const evalRes = await send('Runtime.evaluate', {
      expression: `(() => { const c = document.querySelector('canvas'); return (c && c.width > 0) ? c.toDataURL('image/png') : ''; })()`,
      returnByValue: true,
    });
    b64 = String(evalRes?.result?.value || '').replace(/^data:image\/png;base64,/, '');
    if (b64.length > 500) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!b64) throw new Error('Empty canvas toDataURL');
  fs.mkdirSync(outPath.substring(0, outPath.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  console.log(`SAVED ${outPath} (${Math.round(b64.length * 0.75 / 1024)} KB)`);

  clearTimeout(killTimer);
  ws.close();
  chrome.kill('SIGKILL');
  process.exit(0);
})().catch((err) => {
  clearTimeout(killTimer);
  console.error(err);
  chrome.kill('SIGKILL');
  process.exit(1);
});
