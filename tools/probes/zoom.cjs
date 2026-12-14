/**
 * One screen, at 2x, cropped to a region — for reading small text.
 *
 * The contact sheet answers "does every screen render". It cannot answer "is this
 * row's metadata correct", because at sheet size an 11px line is three pixels of
 * grey. This drives one screen at a time and photographs it at device scale 2, so a
 * 10px label becomes 20px and can actually be read — then optionally crops, because
 * a 2600px-wide screenshot is no easier to examine than the screen it came from.
 *
 *   node tools/probes/zoom.cjs planner
 *   node tools/probes/zoom.cjs planner --region=0,600,1280,400
 *   node tools/probes/zoom.cjs list --scale=3 --full
 *   node tools/probes/zoom.cjs settings --url=http://localhost:5173/#/settings
 *
 * Output: tools/.out/zoom/<view>[-region].png
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { STUB } = require('../lib/tauri-stub.cjs');
const { VIEWS, SEED_SCRIPT } = require('../lib/seed.cjs');

const root = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const flag = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=')[1] : d;
};

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const URL = flag('url', 'http://localhost:5173/');
const WIDTH = Number(flag('width', 1280));
const HEIGHT = Number(flag('height', 800));
const SCALE = Number(flag('scale', 2));
const REGION = flag('region', null); // x,y,w,h in CSS pixels
const PORT = 9400 + (process.pid % 300);
const viewName = args.find((a) => !a.startsWith('-')) || 'dashboard';
const view = VIEWS[viewName];
if (!view) {
  console.error(`Unknown view "${viewName}". Known: ${Object.keys(VIEWS).join(', ')}`);
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (!EDGE) {
    console.error('Microsoft Edge not found.');
    process.exit(2);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'zoom-'));
  const edge = spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    `--window-size=${WIDTH},${HEIGHT}`,
    'about:blank',
  ]);

  let cdp;
  for (let i = 0; i < 80 && !cdp; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r, j) => {
          ws.addEventListener('open', r, { once: true });
          ws.addEventListener('error', j, { once: true });
        });
        let id = 0;
        const waiting = new Map();
        ws.addEventListener('message', (e) => {
          const m = JSON.parse(e.data);
          if (m.id && waiting.has(m.id)) {
            waiting.get(m.id)(m.result);
            waiting.delete(m.id);
          }
        });
        const send = (method, params = {}) =>
          new Promise((res) => {
            const i = ++id;
            waiting.set(i, res);
            ws.send(JSON.stringify({ id: i, method, params }));
          });
        const evaluate = async (expression) => {
          const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
          return r.result?.value;
        };
        cdp = { send, evaluate, close: () => ws.close() };
      }
    } catch {
      /* not up */
    }
    if (!cdp) await sleep(250);
  }
  if (!cdp) {
    console.error('Could not attach to the browser.');
    edge.kill();
    process.exit(2);
  }

  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: SCALE,
    mobile: false,
  });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1500);
  await cdp.evaluate(SEED_SCRIPT + '\n"seeded"');
  await cdp.send('Page.navigate', { url: URL });

  for (let i = 0; i < 60; i++) {
    const ready = await cdp
      .evaluate("document.readyState === 'complete' && document.querySelectorAll('button').length > 10")
      .catch(() => false);
    if (ready) break;
    await sleep(200);
  }

  // Reach the screen the same way a person does.
  if (view.focus) {
    await cdp.evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('title') || '') === 'Focus Mode');
      if (b) b.click();
      return Boolean(b);
    })()`);
  } else {
    await cdp.evaluate(`(() => {
      const want = ${JSON.stringify(view.nav)};
      const nodes = [...document.querySelectorAll('button, a')];
      const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
      const hit = nodes.find((b) => label(b).toLowerCase() === want.toLowerCase())
        || nodes.find((b) => label(b).toLowerCase().includes(want.toLowerCase()));
      if (hit) hit.click();
      return Boolean(hit);
    })()`);
  }

  for (let i = 0; i < 40; i++) {
    const arrived = await cdp
      .evaluate(`new RegExp(${JSON.stringify(view.ready)}, 'i').test(document.body.innerText)`)
      .catch(() => false);
    if (arrived) break;
    await sleep(200);
  }
  // Wait for entrance animations to finish, or the picture is of a half-faded page.
  for (let i = 0; i < 30; i++) {
    const settled = await cdp
      .evaluate("document.getAnimations().every((a) => a.playState !== 'running')")
      .catch(() => true);
    if (settled) break;
    await sleep(100);
  }
  await sleep(200);

  const clip = REGION
    ? (() => {
        const [x, y, w, h] = REGION.split(',').map(Number);
        return { x, y, width: w, height: h, scale: 1 };
      })()
    : undefined;

  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
    ...(clip ? { clip } : {}),
  });

  const outDir = path.join(root, 'tools', '.out', 'zoom');
  fs.mkdirSync(outDir, { recursive: true });
  const suffix = REGION ? `-${REGION.replace(/,/g, '_')}` : '';
  const file = path.join(outDir, `${viewName}${suffix}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));

  const text = await cdp.evaluate('document.body.innerText.slice(0, 400)');
  cdp.close();
  edge.kill();
  await sleep(300);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* the OS clears %TEMP% */
  }

  console.log(`${path.relative(root, file)}  ${WIDTH}x${HEIGHT} @${SCALE}x${REGION ? ` region ${REGION}` : ''}`);
  console.log(`  on screen: ${String(text).replace(/\s+/g, ' ').slice(0, 160)}`);
})().catch((err) => {
  console.error(`zoom failed: ${err.message}`);
  process.exit(2);
});
