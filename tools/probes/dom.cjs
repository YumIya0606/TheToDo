/**
 * Ask the real app a question about the DOM of one screen.
 *
 * The screenshot harness proves what a screen *looks* like; this proves what it
 * is *made of*, which is the only way to settle "is that ellipsis a clipped
 * description or a stray glyph" without guessing from a picture.
 *
 * Usage:
 *   node tools/dom.cjs <view> <selector> [--html] [--text] [--box] [--all]
 *
 * Examples:
 *   node tools/dom.cjs list ".group" --html
 *   node tools/dom.cjs dashboard "main" --text
 *   node tools/dom.cjs planner "button" --box --all
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const probeSource = fs.readFileSync(path.join(__dirname, 'probe-ui.cjs'), 'utf8');
const STUB_MATCH = probeSource.match(/const STUB = `([\s\S]*?)`;\n/);
if (!STUB_MATCH) throw new Error('no stub in probe-ui.cjs');
// eslint-disable-next-line no-eval
const STUB = eval('`' + STUB_MATCH[1] + '`');

const { VIEWS, SEED_SCRIPT } = require('../lib/seed.cjs');

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const args = process.argv.slice(2);
const has = (f) => args.includes(`--${f}`);
const viewName = args.find((a) => a in VIEWS) || 'dashboard';
const selector = args.find((a) => a !== `--${a}` && !a.startsWith('--') && a !== viewName) || 'main';
const URL = process.env.VITE_URL || 'http://localhost:5173/';
const PORT = 9222 + ((process.pid + 37) % 400);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.waiting = new Map(); this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.waiting.has(id)) { this.waiting.delete(id); reject(new Error(method + ' timed out')); } }, 60000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result.value;
  }
}

async function connect(port) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!page) { await sleep(250); continue; }
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((res2, rej) => {
        ws.addEventListener('open', res2, { once: true });
        ws.addEventListener('error', () => rej(new Error('ws failed')), { once: true });
      });
      return new Cdp(ws);
    } catch { await sleep(250); }
  }
  throw new Error('could not reach a page target');
}

async function waitFor(cdp, expr, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await cdp.eval(`Boolean(${expr})`)) return true; } catch { /* mid-nav */ }
    await sleep(200);
  }
  return false;
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'thetodo-dom-'));
  spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000',
    'about:blank'], { stdio: 'ignore' });

  const cdp = await connect(PORT);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  await cdp.send('Page.navigate', { url: URL });
  await sleep(1800);
  await cdp.eval(SEED_SCRIPT + '\n"seeded"');

  const view = VIEWS[viewName];
  await cdp.eval('window.__domDoc = 1; "x"').catch(() => {});
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(cdp, `typeof window.__domDoc === 'undefined' && [...document.querySelectorAll('button')].length > 10`, 15000);

  if (view.focus) {
    // Focus Mode is its own full-window mode, reached from the sidebar rail
    // rather than a nav item, so it needs its own way in.
    await cdp.eval(`
      (() => {
        const b = [...document.querySelectorAll('button')].find(
          (x) => (x.getAttribute('title') || '') === 'Focus Mode');
        if (b) b.click();
        return Boolean(b);
      })()`);
    await waitFor(cdp, `new RegExp(${JSON.stringify(view.ready)}, 'i').test(document.body.innerText)`, 8000);
  } else if (view.nav) {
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
    await waitFor(cdp, `new RegExp(${JSON.stringify(view.ready)}, 'i').test(document.body.innerText)`, 8000);
  }
  await sleep(600);

  /** What extends below the fold, and what it is. */
  if (args.includes('--offscreen')) {
    console.log(await cdp.eval(`(() => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.bottom > 801 && r.height > 0) out.push(el.tagName + ' ' + Math.round(r.y) + '..' + Math.round(r.bottom) + ' h=' + Math.round(r.height) + ' ' + String(el.className).slice(0, 90));
      }
      return out.slice(0, 15).join('\\n');
    })()`));
    process.exit(0);
  }

  /** An arbitrary question about the screen, for geometry no selector describes. */
  const evalArg = process.argv.find((a) => a.startsWith('--eval='));
  if (evalArg) {
    console.log(await cdp.eval(evalArg.slice('--eval='.length)));
    process.exit(0);
  }
  if (args.includes('--eval-file')) {
    const file = process.argv[process.argv.indexOf('--eval-file') + 1];
    console.log(await cdp.eval(fs.readFileSync(file, 'utf8')));
    process.exit(0);
  }

  const mode = has('html') ? 'html' : has('text') ? 'text' : has('box') ? 'box' : 'text';
  const many = has('all') ? '' : '[0]';
  const expr = `
    (() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      if (!els.length) return 'no match for ' + ${JSON.stringify(selector)};
      const take = ${has('all') ? 'els.slice(0, 40)' : 'els.slice(0, 1)'};
      return take.map((el) => {
        if (${JSON.stringify(mode)} === 'html') return el.outerHTML;
        if (${JSON.stringify(mode)} === 'text') return el.innerText;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { tag: el.tagName, cls: el.className.toString().slice(0,120),
          box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
          text: (el.innerText || '').slice(0, 60).replace(/\\s+/g, ' '),
          color: cs.color, bg: cs.backgroundColor, fs: cs.fontSize, lh: cs.lineHeight };
      }).map((x) => (typeof x === 'string' ? x : JSON.stringify(x, null, 1))).join('\\n---\\n');
    })()
  `;
  console.log(await cdp.eval(expr));
  process.exit(0);
})();
