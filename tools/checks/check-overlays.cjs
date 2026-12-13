/**
 * Every overlay has to cover the window, not the page it was opened from.
 *
 * `position: fixed` resolves against the nearest ancestor that establishes a
 * containing block — a transform, a filter, a backdrop-filter — and the app's
 * entrance animations used to leave a `translateY(0)` behind. A settled transform is
 * still a transform, so each view's animated wrapper silently became the box that
 * every modal inside it was measured against. On a long page that meant a dim which
 * stopped short of the window: a bright strip of the day view along the bottom of
 * the first screen a new student ever sees.
 *
 * This opens each overlay the app has and measures the dim against the window.
 *
 *   node tools/checks/check-overlays.cjs
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { STUB } = require('../lib/tauri-stub.cjs');
const { SEED_SCRIPT } = require('../lib/seed.cjs');

const URL = process.env.THETODO_URL || 'http://localhost:5173/';
const PORT = 9339;
const W = 1440;
const H = 900;
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How the dim compares with the window, plus the nearest transformed ancestor. */
const MEASURE = `(() => {
  const overlays = [...document.querySelectorAll('div')].filter((d) =>
    /fixed inset-0/.test(String(d.className)) && /bg-black/.test(String(d.className)));
  if (!overlays.length) return { found: false };
  const el = overlays[overlays.length - 1];
  const r = el.getBoundingClientRect();
  let culprit = null;
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    const cs = getComputedStyle(a);
    const why =
      cs.transform !== 'none' ? 'transform ' + cs.transform :
      cs.filter !== 'none' ? 'filter' :
      cs.backdropFilter !== 'none' ? 'backdrop-filter' : null;
    if (why) { culprit = { cls: String(a.className).slice(0, 50), why }; break; }
  }
  const card = el.querySelector('div');
  const c = card && card.getBoundingClientRect();
  return {
    found: true,
    dim: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
    card: c ? { top: Math.round(c.top), h: Math.round(c.height), fits: c.top >= -1 && c.bottom <= innerHeight + 1 } : null,
    viewport: { w: innerWidth, h: innerHeight },
    culprit,
  };
})()`;

(async () => {
  if (!EDGE) {
    console.error('Microsoft Edge not found; this check drives it.');
    process.exit(2);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'overlays-'));
  const edge = spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    `--window-size=${W},${H}`,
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
      /* not up yet */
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1400);
  await cdp.evaluate(SEED_SCRIPT + '\n"seeded"');

  const waitShell = async () => {
    for (let i = 0; i < 60; i++) {
      const ready = await cdp
        .evaluate("document.readyState === 'complete' && document.querySelectorAll('button').length > 10")
        .catch(() => false);
      if (ready) return;
      await sleep(200);
    }
  };
  const settle = async () => {
    for (let i = 0; i < 30; i++) {
      const done = await cdp
        .evaluate("document.getAnimations().every((a) => a.playState !== 'running')")
        .catch(() => true);
      if (done) return;
      await sleep(100);
    }
  };
  const clickLabel = (text) =>
    cdp.evaluate(`(() => {
      const want = ${JSON.stringify(text)}.toLowerCase();
      const b = [...document.querySelectorAll('button, a')].find((x) =>
        ((x.getAttribute('aria-label') || x.textContent || '').trim()).toLowerCase() === want)
        || [...document.querySelectorAll('button, a')].find((x) =>
        ((x.getAttribute('aria-label') || x.textContent || '').trim()).toLowerCase().includes(want));
      if (!b) return false;
      b.click();
      return true;
    })()`);
  const pressEscape = () =>
    cdp.evaluate(
      "(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))"
    );

  const cases = [];
  const open = async (name, fn) => {
    await cdp.send('Page.navigate', { url: URL });
    await waitShell();
    await sleep(400);
    const clicked = await fn();
    if (!clicked) {
      cases.push({ name, skipped: true });
      return;
    }
    await sleep(500);
    await settle();
    cases.push({ name, ...(await cdp.evaluate(MEASURE)) });
    await pressEscape();
    await sleep(300);
  };

  await open('New Item (add task)', async () => {
    await clickLabel('Tasks');
    await sleep(400);
    return clickLabel('New Item');
  });
  await open('Command palette', () =>
    cdp.evaluate(
      "(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))"
    ).then(() => true)
  );
  await open('Settings · Analytics', async () => {
    await clickLabel('Overview');
    await sleep(400);
    return clickLabel('Study time');
  });

  cdp.close();
  edge.kill();
  await sleep(400);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* the OS clears %TEMP% */
  }

  console.log('\nOverlays against the window\n');
  let failed = 0;
  for (const c of cases) {
    if (c.skipped) {
      console.log(`  skip  ${c.name} — not reachable from this harness`);
      continue;
    }
    if (!c.found) {
      console.log(`  skip  ${c.name} — did not open`);
      continue;
    }
    const covers =
      c.dim.top <= 0 &&
      c.dim.left <= 0 &&
      c.dim.top + c.dim.h >= c.viewport.h &&
      c.dim.left + c.dim.w >= c.viewport.w;
    const cardOk = !c.card || c.card.fits;
    if (!covers || !cardOk) failed++;
    console.log(`  ${covers && cardOk ? 'ok  ' : 'FAIL'} ${c.name}`);
    console.log(`        dim ${c.dim.w}x${c.dim.h} at (${c.dim.left},${c.dim.top}), window ${c.viewport.w}x${c.viewport.h}`);
    if (!cardOk && c.card) console.log(`        the panel runs past the bottom: top ${c.card.top} height ${c.card.h}`);
    if (c.culprit) console.log(`        containing block: ${c.culprit.cls} (${c.culprit.why})`);
  }
  console.log(failed === 0 ? '\n  PASS\n' : `\n  ${failed} overlay(s) do not cover the window\n`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error(`Could not run the overlay check: ${err.message}`);
  process.exit(2);
});
