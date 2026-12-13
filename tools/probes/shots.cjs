/**
 * Screenshot every screen, so a visual claim can be checked instead of guessed.
 *
 * tools/probe-ui.cjs already answers "did the view render and is the text all
 * there". That cannot see a clipped button, a colour that fails contrast, or two
 * panels overlapping — all of which typecheck and all of which pass a text check.
 *
 * This reuses the same Tauri stub (it is required: every `invoke` throws outside
 * Tauri, so the views would not mount at all in a plain browser) and captures a
 * full-page PNG per view into tools/shots/.
 *
 * Usage:  node tools/shots.cjs [view ...] [--width=1600] [--height=1000] [--theme=light]
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const probeSource = fs.readFileSync(path.join(__dirname, 'probe-ui.cjs'), 'utf8');

/** The stub is defined inside probe-ui.cjs; lift it out rather than duplicate it. */
const STUB_MATCH = probeSource.match(/const STUB = `([\s\S]*?)`;\n/);
if (!STUB_MATCH) {
  console.error('Could not find the Tauri stub in tools/probe-ui.cjs');
  process.exit(2);
}
// eslint-disable-next-line no-eval
const STUB = eval('`' + STUB_MATCH[1] + '`');

const { VIEWS, SEED_SCRIPT } = require('../lib/seed.cjs');

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : dflt;
};
const URL = process.env.VITE_URL || 'http://localhost:5173/';
const WIDTH = Number(flag('width', 1600));
const HEIGHT = Number(flag('height', 1000));
const THEME = flag('theme', 'dark');
const OUT = path.join(root, 'tools', 'shots');
fs.mkdirSync(OUT, { recursive: true });

const PORT = 9222 + ((process.pid + 91) % 400);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.waiting.has(id)) {
          this.waiting.delete(id);
          reject(new Error(method + ' timed out'));
        }
      }, 60000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    }
    return r.result.value;
  }
}

async function connect(port) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!page) {
        await sleep(250);
        continue;
      }
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', () => reject(new Error('ws failed')), { once: true });
      });
      return new Cdp(ws);
    } catch {
      await sleep(250);
    }
  }
  throw new Error('could not reach a page target');
}


/**
 * Wait for the screen's motion to finish before capturing it.
 *
 * Cards and panels fade and slide in with framer-motion, which uses the Web
 * Animations API. Capturing at a fixed delay after the screen's text appears
 * caught some of them half-transparent — the SilentBoy cards, for instance, came
 * out looking like a broken, unreadable screen that was in fact mid-fade. The
 * browser will say exactly when the motion is done, so ask it rather than guess a
 * delay.
 */
async function settleMotion(cdp, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const done = await cdp
      .eval(
        `(() => {
          const running = document.getAnimations().filter(
            (a) => a.playState === 'running' && (a.effect?.getComputedTiming?.().endTime ?? 0) > 0
          );
          return running.length === 0;
        })()`
      )
      .catch(() => true);
    if (done) return;
    await sleep(80);
  }
}

async function waitFor(cdp, expression, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.eval(`Boolean(${expression})`)) return true;
    } catch {
      /* mid-navigation */
    }
    await sleep(200);
  }
  return false;
}

(async () => {
  if (!EDGE) {
    console.error('Edge not found');
    process.exit(2);
  }
  const wanted = args.filter((a) => a in VIEWS);
  const names = wanted.length ? wanted : Object.keys(VIEWS);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'thetodo-shots-'));
  spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    `--window-size=${WIDTH},${HEIGHT}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const cdp = await connect(PORT);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
  });

  await cdp.send('Page.navigate', { url: URL });
  await sleep(1800);
  await cdp.eval(SEED_SCRIPT + '\n"seeded"');

  for (const name of names) {
    const view = VIEWS[name];
    await cdp.eval('window.__shotsDoc = 1; "x"').catch(() => {});
    await cdp.send('Page.navigate', { url: URL });
    await waitFor(
      cdp,
      `typeof window.__shotsDoc === 'undefined'
         && document.readyState === 'complete'
         && [...document.querySelectorAll('button')].length > 10`,
      15000
    );
    await sleep(900);

    if (view.focus) {
      // Focus Mode is reached from the focus overlay's own entry point.
      await cdp.eval(`
        (() => {
          const b = [...document.querySelectorAll('button')].find((x) =>
            /focus/i.test((x.getAttribute('title') || '') + ' ' + (x.textContent || '')));
          if (b) b.click();
          return Boolean(b);
        })()
      `);
    } else {
      await cdp.eval(`
        (() => {
          const want = ${JSON.stringify(view.nav)};
          const nodes = [...document.querySelectorAll('button, a')];
          const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
          const hit = nodes.find((b) => label(b).toLowerCase() === want.toLowerCase())
            || nodes.find((b) => label(b).toLowerCase().includes(want.toLowerCase()));
          if (hit) hit.click();
          return Boolean(hit);
        })()
      `);
    }

    await waitFor(cdp, `new RegExp(${JSON.stringify(view.ready)}, 'i').test(document.body.innerText)`, 8000);
    await sleep(250);
    await settleMotion(cdp);

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(OUT, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));

    const errors = cdp.events
      .filter((e) => e.method === 'Runtime.exceptionThrown')
      .map((e) => e.params.exceptionDetails.exception?.description?.split('\n')[0] || 'exception');
    console.log(`  ${path.relative(root, file)}  ${WIDTH}x${HEIGHT}  ${errors.length ? 'ERRORS: ' + errors.join(' | ') : ''}`);
    cdp.events.length = 0;
  }

  /**
   * One contact sheet of everything, so a review can look at the whole product.
   *
   * Reviewing fourteen 1600x1000 images one at a time is slow and easy to do
   * halfway. This lays them out on one page — the same browser, the same shots —
   * so "does any screen look wrong next to the others" is one look instead of
   * fourteen.
   */
  if (!args.includes('--no-sheet')) {
    const cells = names.map((n) => {
      const data = fs.readFileSync(path.join(OUT, `${n}.png`)).toString('base64');
      return `<figure><img src="data:image/png;base64,${data}"><figcaption>${n}</figcaption></figure>`;
    });
    const sheet = `<!doctype html><meta charset="utf-8"><style>
      body{margin:0;background:#0b1220;font:600 13px/1.2 Segoe UI,sans-serif;color:#9fb3c8}
      main{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;padding:10px}
      figure{margin:0}
      img{width:100%;display:block;border:1px solid #1e3350;border-radius:4px}
      figcaption{padding:3px 0 0 2px;letter-spacing:.08em;text-transform:uppercase;font-size:10px}
    </style><main>${cells.join('')}</main>`;
    // Written to a file: Chrome refuses a top-level navigation to a data: URL,
    // so the sheet silently never loaded and the screenshot came back as the last
    // app screen — which is exactly how a review ends up judging one screen and
    // calling it fourteen.
    const sheetPath = path.join(OUT, '_sheet.html');
    fs.writeFileSync(sheetPath, sheet);
    const fileUrl = 'file:///' + sheetPath.split(path.sep).join('/');
    await cdp.send('Page.navigate', { url: fileUrl });
    await sleep(2500);
    // Ask the page how tall it actually is. The height used to be estimated from
    // the column count and a fudge factor, so the last row was cropped — and a
    // cropped row reads as "this screen is cut off" when the screen is fine.
    const sheetHeight = await cdp.eval(
      'Math.ceil(document.querySelector("main").getBoundingClientRect().height)'
    );
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: WIDTH, height: Math.max(200, sheetHeight), scale: 1 },
    }).catch(() => null);
    if (shot) {
      const file = path.join(OUT, '_sheet.png');
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      console.log(`  ${path.relative(root, file)}  all ${names.length} screens`);
    }
  }

  process.exit(0);
})();
