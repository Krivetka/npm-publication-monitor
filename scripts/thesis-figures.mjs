// Takes the screenshots of the thesis (documentation/thesis/assets/images/*.png) from a running
// dashboard in a headless browser.
//
//   node scripts/thesis-figures.mjs <base-url> [name ...]      only the named figures, when names are given
//
// Use an instance that runs as a public demonstration (PUBLIC_DEMO=1): its answers hold
// pseudonyms in the place of npm account names, so the figures can be published.
// Needs Microsoft Edge or Chrome (EDGE_PATH overrides the location).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const base = process.argv[2]?.replace(/\/$/, '');
if (!base) {
  console.error('usage: node scripts/thesis-figures.mjs <base-url>');
  process.exit(2);
}
const OUT = 'documentation/thesis/assets/images';
const EDGE = process.env.EDGE_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));
if (!EDGE) throw new Error('no Edge or Chrome found; set EDGE_PATH');

const api = async (path) => (await fetch(`${base}/api/v1${path}`)).json();
// an alert with a full card: both stages fired, a published version, an evidence snapshot
const alerts = (await api('/events?alert=true&limit=40')).items;
const alert = alerts.find((a) => a.stage2?.kind === 'publish' && (a.stage1?.features?.length ?? 0) >= 2 && (a.stage2?.features?.length ?? 0) >= 2) ?? alerts[0];
if (!alert) throw new Error('the instance has no alert to show');
if ((await api('/status')).collector === undefined) throw new Error('the instance does not answer');

const DESKTOP = { width: 1280, height: 1100, dpr: 2, touch: false };
const PHONE = { width: 390, height: 844, dpr: 2, touch: true };
const SHOTS = [
  ['overview', '/', DESKTOP],
  ['feed', '/feed', DESKTOP],
  ['event-card', `/event/${alert.seq}`, DESKTOP],
  ['event-card-full', `/event/${alert.seq}`, { ...DESKTOP, width: 1100, full: true, until: 'Publication' }],
  ['package', `/package/${encodeURIComponent(alert.package)}`, DESKTOP],
  ['stage1', '/stage1?feature=rate_package', DESKTOP],
  ['stats', '/stats', DESKTOP],
  ['swagger', '/api/docs', DESKTOP],
  ['phone-overview', '/', PHONE],
  ['phone-event', `/event/${alert.seq}`, PHONE],
];

const profile = mkdtempSync(join(tmpdir(), 'thesis-figures-'));
const port = 9300 + Math.floor(Math.random() * 300);
const browser = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-features=Translate,TranslateUI', '--lang=en-US', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 60 && !target; i++) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  } catch {
    await sleep(250);
  }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.once('open', r));
let id = 0;
const pending = new Map();
ws.on('message', (m) => {
  const d = JSON.parse(m);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const n = ++id;
    pending.set(n, r);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
// a page is ready when its loading placeholders are gone (the data came), 15 s at most
const settled = async (least) => {
  await sleep(least);
  for (let i = 0; i < 50 && (await evaluate(`Boolean(document.querySelector('[aria-busy="true"], [class*="sk-"]')) || /Loading…|Reconnecting|Connecting…/.test(document.body.innerText)`)); i++) await sleep(300);
  await sleep(500);
};
const shoot = async (file, vp) => {
  // a full figure takes the whole page, or the page down to the heading named in "until"
  const height = vp.full
    ? await evaluate(`(() => { const h = [...document.querySelectorAll('h1, h2, h3')].find((e) => e.textContent.trim() === ${JSON.stringify(vp.until ?? '')}); return Math.round(h ? h.getBoundingClientRect().top + scrollY - 16 : document.documentElement.scrollHeight); })()`)
    : vp.height;
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: Boolean(vp.full), clip: { x: 0, y: 0, width: vp.width, height, scale: 1 } });
  writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
};

await send('Page.enable');
const tmp = mkdtempSync(join(tmpdir(), 'thesis-figures-out-'));
const only = process.argv.slice(3);
for (const [name, path, vp] of SHOTS) {
  if (only.length && !only.includes(name)) continue;
  await send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: vp.dpr, mobile: vp.touch });
  await send('Emulation.setTouchEmulationEnabled', { enabled: vp.touch, maxTouchPoints: vp.touch ? 5 : 0 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'pointer', value: vp.touch ? 'coarse' : 'fine' }, { name: 'hover', value: vp.touch ? 'none' : 'hover' }] });
  await send('Page.navigate', { url: `${base}${path}` });
  await settled(name === 'swagger' ? 5000 : 2500);
  const file = name.startsWith('phone-') ? join(tmp, `${name}.png`) : join(OUT, `${name}.png`);
  await shoot(file, vp);
  console.log(name, path);
}

// the phone figure: the two phone screens side by side on a white sheet
if (!only.length || only.includes('phone')) {
const sheet = join(tmp, 'phone.html');
writeFileSync(
  sheet,
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;display:flex;gap:24px;padding:16px;width:${390 * 2 + 24}px}img{width:390px;height:844px;display:block;border:1px solid #C9C7C0;border-radius:14px}</style>
<img src="${pathToFileURL(join(tmp, 'phone-overview.png')).href}"><img src="${pathToFileURL(join(tmp, 'phone-event.png')).href}">`,
);
const sheetVp = { width: 390 * 2 + 24 + 32 + 4, height: 844 + 32 + 2, dpr: 2, touch: false };
await send('Emulation.setDeviceMetricsOverride', { width: sheetVp.width, height: sheetVp.height, deviceScaleFactor: sheetVp.dpr, mobile: false });
await send('Emulation.setTouchEmulationEnabled', { enabled: false });
await send('Page.navigate', { url: pathToFileURL(resolve(sheet)).href });
await sleep(1500);
await shoot(join(OUT, 'phone.png'), sheetVp);
console.log('phone (overview and event card)');
}

await send('Browser.close').catch(() => {});
ws.close();
browser.kill();
await sleep(500);
for (const dir of [profile, tmp]) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* the browser may still hold a file */
  }
}
console.log(`alert shown: seq ${alert.seq}, package ${alert.package}`);
