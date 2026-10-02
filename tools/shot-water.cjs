const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Screenshot the focus-mode water at every level at once.
 *
 * The app shows one level at a time, and a session four seconds old fills the
 * circle by a tenth of a percent — so judging the animation from the app means
 * either waiting an hour or poking at React's inline styles, which it overwrites
 * on the next tick. A preview page that mounts the component directly has neither
 * problem, and it imports the component from source so there is no copy to drift.
 *
 *   node tools/shot-water.cjs
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const PORT = 9900 + (process.pid % 90);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'water-shot-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.VITE_URL || 'http://localhost:5173/water-preview.html';

async function main() {
  if (!EDGE) {
    console.error('Edge not found; cannot capture.');
    process.exit(2);
  }
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run',
      '--hide-scrollbars',
      '--window-size=1500,420',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const ws = await (async () => {
    for (let i = 0; i < 120; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
        const t = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
        if (t) {
          const s = new WebSocket(t.webSocketDebuggerUrl);
          await new Promise((res, rej) => {
            s.addEventListener('open', res, { once: true });
            s.addEventListener('error', rej, { once: true });
          });
          return s;
        }
      } catch {}
      await sleep(200);
    }
    throw new Error('no page target');
  })();

  let id = 0;
  const waiting = new Map();
  const errors = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map((a) => a.description || a.value).join(' '));
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      waiting.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
      setTimeout(() => waiting.has(i) && (waiting.delete(i), reject(new Error('timeout'))), 30000);
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.navigate', { url: URL });
  // Long enough for the surface animations to be mid-travel rather than at their
  // starting position, which is the worst frame to judge them from.
  await sleep(3500);

  // No `captureBeyondViewport`: the surface strips are half as wide again as the
  // circle and carry `will-change`, so the compositor promotes them to their own
  // layers, and asking for beyond-viewport capture of those returns a blank
  // surface. Capturing what is actually on screen is both simpler and honest.
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const out = path.join(process.cwd(), 'tools', 'water-check.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log(`\n  written: ${out}`);
  if (errors.length) {
    console.log('\n  page errors:');
    for (const e of errors.slice(0, 3)) console.log('   ', String(e).slice(0, 200));
  }
  console.log('');

  edge.kill();
  await sleep(300);
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});