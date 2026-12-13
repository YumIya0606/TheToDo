/**
 * Measure every screen instead of squinting at it.
 *
 * A screenshot shows one size on one machine. This walks all 14 screens in a real
 * engine and asks the DOM the questions a visual review asks by eye, but with
 * numbers: what is off-screen, what is too small to read, what does not meet
 * contrast, what is clickable but unnamed, what two things sit on top of each
 * other.
 *
 * Usage:  node tools/audit-dom.cjs [view ...] [--width=1280] [--height=800]
 *
 * Exit code 1 if anything was found, so it can gate a commit.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
// One copy of the stand-in for Tauri, shared with the probes. Reading it out of
// another file's template literal cannot work: that literal contains multi-line
// interpolations, so its source text is not the string it produces.
const { STUB } = require('../lib/tauri-stub.cjs');
const { VIEWS, SEED_SCRIPT } = require('../lib/seed.cjs');

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const args = process.argv.slice(2);
const flag = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=')[1] : d;
};
const URL = process.env.VITE_URL || 'http://localhost:5173/';
const WIDTH = Number(flag('width', 1280));
const HEIGHT = Number(flag('height', 800));
const ZOOM = Number(flag('zoom', 1));
const PORT = 9222 + ((process.pid + 173) % 400);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const seedScript = SEED_SCRIPT;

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
      await new Promise((r2, rj) => {
        ws.addEventListener('open', r2, { once: true });
        ws.addEventListener('error', () => rj(new Error('ws failed')), { once: true });
      });
      return new Cdp(ws);
    } catch { await sleep(250); }
  }
  throw new Error('could not reach a page target');
}

/**
 * Wait for the screen's motion to finish before measuring it.
 *
 * framer-motion fades and slides panels in through the Web Animations API, and a
 * fixed delay is a guess. Asking the browser when it has finished is not — and a
 * measurement taken mid-fade produced findings that no rerun could reproduce.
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

async function waitFor(cdp, expr, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await cdp.eval(`Boolean(${expr})`)) return true; } catch { /* mid-nav */ }
    await sleep(200);
  }
  return false;
}

/**
 * The page-side auditor.
 *
 * Kept as one expression so it runs against the live document with no build step.
 * Contrast is computed against the nearest ancestor with a non-transparent
 * background, which is what the eye actually sees on a stacked, blurred UI.
 */
const AUDIT = (w, h) => `(() => {
  const W = ${w}, H = ${h};
  const out = { overflow: [], small: [], contrast: [], unnamed: [], overlap: [], hidden: [], tiny: [] };
  // Colours are resolved by painting into a 1x1 canvas rather than by regex.
  // Tailwind v4 computes colour in oklch(), so a regex for rgb() matched almost
  // nothing and the contrast check silently measured four elements per screen.
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const parse = (c) => {
    if (!c || c === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch { return null; }
  };  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (fg, bg) => {
    const a = fg.a;
    return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
  };
  const bgOf = (el) => {
    let node = el;
    while (node && node !== document.documentElement) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0.55) return c;
      node = node.parentElement;
    }
    return { r: 10, g: 25, b: 47, a: 1 };
  };
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const label = (el) => (el.innerText || el.textContent || el.getAttribute('aria-label') || el.tagName)
    .replace(/\\s+/g, ' ').trim().slice(0, 48);
  const desc = (el) => {
    const r = el.getBoundingClientRect();
    return label(el) + ' [' + el.tagName.toLowerCase() + ' ' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ']';
  };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const all = [...document.querySelectorAll('body *')].filter(visible);
  const textNodes = all.filter((el) => {
    // Only elements that own text directly, or a leaf-ish container.
    return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
  });

  for (const el of textNodes) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    // Inside a horizontal scroller, past the right edge is reachable, not clipped.
    let scroller = el.parentElement;
    let scrollable = false;
    while (scroller) {
      const scs = getComputedStyle(scroller);
      if ((scs.overflowX === 'auto' || scs.overflowX === 'scroll') && scroller.scrollWidth > scroller.clientWidth + 2) { scrollable = true; break; }
      scroller = scroller.parentElement;
    }
    if (!scrollable && (r.right > W + 1 || r.left < -1)) out.overflow.push(desc(el) + ' right=' + Math.round(r.right));
    if (size < 10) out.small.push(desc(el) + ' ' + size + 'px');
    // Contrast: only judge opaque-ish text.
    const fgc = parse(cs.color);
    if (fgc && fgc.a > 0.35) {
      const bg = bgOf(el);
      const eff = fgc.a < 1 ? over(fgc, bg) : fgc;
      const cr = ratio(eff, bg);
      const big = size >= 18.66 || (size >= 14 && Number(cs.fontWeight) >= 700);
      const min = big ? 3 : 4.5;
      // Keep the worst few regardless of the threshold, so "0 findings" can be
      // told apart from "the measurement silently stopped running".
      if (!out._worst) out._worst = [];
      out._worst.push({ cr: Number(cr.toFixed(2)), d: desc(el) + ' ' + cr.toFixed(2) + ':1 (needs ' + min + ')' });
      if (cr < min) out.contrast.push(desc(el) + ' ' + cr.toFixed(2) + ':1 needs ' + min);
    }
  }

  // Clickable but unnamed.
  for (const el of all) {
    if (!/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) continue;
    const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || '').trim();
    if (!name) out.unnamed.push(desc(el) + ' ' + (el.getAttribute('class') || '').slice(0, 70));
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 16) out.tiny.push(desc(el) + ' target ' + Math.round(r.width) + 'x' + Math.round(r.height));
  }

  // Two interactive things whose centres are within 2px of each other.
  const clickables = all.filter((el) => /^(BUTTON|A)$/.test(el.tagName)).map((el) => {
    const r = el.getBoundingClientRect();
    return { el, r, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
  });
  for (let i = 0; i < clickables.length; i++) {
    for (let j = i + 1; j < clickables.length; j++) {
      const a = clickables[i], b = clickables[j];
      if (Math.abs(a.cx - b.cx) < 2 && Math.abs(a.cy - b.cy) < 2) {
        out.overlap.push(desc(a.el) + ' vs ' + desc(b.el));
      }
    }
  }

  // Content clipped by its own scroll container without a scrollbar affordance.
  for (const el of all) {
    const cs = getComputedStyle(el);
    // The app shell is  at the window size on purpose; an
    // absolutely-positioned decoration reaching past the bottom is clipped, not lost.
    if (el.id === 'root' || el.parentElement?.id === 'root' || el === document.body) continue;
    // Decorative-only subtrees are clipped on purpose and carry nothing to read.
    if (el.closest('[aria-hidden="true"]')) continue;
    if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') continue; // deliberate clamp
    if (cs.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0) {
      out.hidden.push(desc(el) + ' scrollH=' + el.scrollHeight + ' clientH=' + el.clientHeight);
    }
  }

  out._stats = { textNodes: textNodes.length, examined: (out._worst || []).length };
  out._worst = (out._worst || []).sort((a, b) => a.cr - b.cr).slice(0, 4);
  return out;
})()`;

(async () => {
  if (!EDGE) { console.error('Edge not found'); process.exit(2); }
  const wanted = args.filter((a) => a in VIEWS);
  const names = wanted.length ? wanted : Object.keys(VIEWS);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'thetodo-audit-'));
  spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    `--window-size=${WIDTH},${HEIGHT}`, 'about:blank'], { stdio: 'ignore' });

  const cdp = await connect(PORT);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

  await cdp.send('Page.navigate', { url: URL });
  await sleep(1800);
  await cdp.eval(seedScript + '\n"seeded"');

  let total = 0;
  const outLines = [];
  for (const name of names) {
    const view = VIEWS[name];
    await cdp.eval('window.__adoc = 1; "x"').catch(() => {});
    await cdp.send('Page.navigate', { url: URL });
    await waitFor(cdp, `typeof window.__adoc === 'undefined' && [...document.querySelectorAll('button')].length > 10`, 15000);
    if (ZOOM !== 1) await cdp.eval(`document.documentElement.style.zoom = '${ZOOM}'; 'zoomed'`);
    await sleep(700);

    if (view.focus) {
      await cdp.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) =>
        /focus/i.test((x.getAttribute('title') || '') + ' ' + (x.textContent || ''))); if (b) b.click(); return Boolean(b); })()`);
    } else {
      await cdp.eval(`(() => {
        const want = ${JSON.stringify(view.nav)};
        const nodes = [...document.querySelectorAll('button, a')];
        const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
        const hit = nodes.find((b) => label(b).toLowerCase() === want.toLowerCase())
          || nodes.find((b) => label(b).toLowerCase().includes(want.toLowerCase()));
        if (hit) hit.click();
        return Boolean(hit);
      })()`);
    }
    await waitFor(cdp, `new RegExp(${JSON.stringify(view.ready)}, 'i').test(document.body.innerText)`, 8000);
    await settleMotion(cdp);
    await sleep(200);

    /**
     * Measure twice.
     *
     * A screen that is still settling — a panel fading in, a list animating to its
     * final height — can report an element mid-transition, which produces a finding
     * that is not there a moment later. A single flaky finding costs more than the
     * extra read: it sends you looking for a bug that does not exist. Only what is
     * true on both reads is reported.
     */
    const r = await cdp.eval(AUDIT(WIDTH, HEIGHT));
    if (Object.entries(r).some(([k, v]) => k[0] !== '_' && Array.isArray(v) && v.length)) {
      await sleep(450);
      const again = await cdp.eval(AUDIT(WIDTH, HEIGHT));
      for (const key of Object.keys(r)) {
        if (key[0] === '_') continue;
        if (!Array.isArray(r[key]) || !Array.isArray(again[key])) continue;
        r[key] = r[key].filter((item) => again[key].includes(item));
      }
      if (again._worst) r._worst = again._worst;
      if (again._stats) r._stats = again._stats;
    }
    let count = 0;
    const block = [];
    for (const key of Object.keys(r)) {
      if (key === '_worst') continue;
      if (key === '_stats') continue;
      const items = r[key];
      if (!items.length) continue;
      count += items.length;
      block.push(`  ${key} (${items.length}):`);
      for (const it of items.slice(0, 6)) block.push(`    - ${it}`);
      if (items.length > 6) block.push(`    … ${items.length - 6} more`);
    }
    total += count;
    if (r._worst && r._worst.length) {
      block.push('  contrast: examined ' + (r._stats ? r._stats.examined + '/' + r._stats.textNodes + ' text nodes' : '?') + ', lowest ' + r._worst.map((x) => x.cr + ':1').join(', '));
    }
    if (count) {
      outLines.push(`${name}  ${count} finding(s)`);
      outLines.push(...block);
    }
  }

  if (total === 0) console.log(`\nDOM audit clean at ${WIDTH}x${HEIGHT} across ${names.length} screens.`);
  else {
    console.log(`\nDOM audit at ${WIDTH}x${HEIGHT} — ${total} finding(s) across ${names.length} screens\n`);
    console.log(outLines.join('\n'));
  }
  fs.writeFileSync(path.join(root, 'tools', `dom-audit-${WIDTH}x${HEIGHT}.txt`), outLines.join('\n'));
  process.exit(total === 0 ? 0 : 1);
})();
