/**
 * The first-run setup guide, measured.
 *
 * A student who has just installed the app meets this screen before anything else,
 * so it is the one surface that cannot afford to look broken. It was reported as a
 * dimmed page with a bright strip of the day view still showing along the bottom —
 * which is what a `fixed inset-0` overlay does when something above it establishes a
 * containing block, so the "full screen" dim is measured against a shorter box.
 *
 *   node tools/checks/check-onboarding.cjs
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { STUB } = require('../lib/tauri-stub.cjs');

const URL = process.env.THETODO_URL || 'http://localhost:5173/';
const PORT = 9338;
const W = 1440;
const H = 900;
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Everything the measurement needs, in one round trip. */
const MEASURE = `(() => {
  const overlay = [...document.querySelectorAll('div')].find((d) =>
    /fixed inset-0/.test(String(d.className)) && /bg-black/.test(String(d.className)));
  if (!overlay) return { found: false };

  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) };
  };

  // What a brand-new fixed box resolves to. If this is not the window height, the
  // containing block is not the viewport and every overlay in the app is short.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none';
  document.body.appendChild(probe);
  const probeBox = box(probe);
  probe.remove();

  // The nearest ancestor that would make a fixed child resolve against it.
  let culprit = null;
  for (let el = overlay.parentElement; el && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el);
    const why =
      cs.transform !== 'none' ? 'transform ' + cs.transform :
      cs.filter !== 'none' ? 'filter ' + cs.filter :
      cs.backdropFilter !== 'none' ? 'backdrop-filter ' + cs.backdropFilter :
      cs.perspective !== 'none' ? 'perspective' :
      cs.contain !== 'none' && cs.contain !== 'normal' ? 'contain ' + cs.contain :
      cs.willChange !== 'auto' ? 'will-change ' + cs.willChange : null;
    if (why) { culprit = { cls: String(el.className).slice(0, 60), why }; break; }
  }

  const card = overlay.querySelector('div');
  return {
    found: true,
    overlay: box(overlay),
    probe: probeBox,
    card: card ? box(card) : null,
    viewport: { w: innerWidth, h: innerHeight },
    culprit,
    inBody: overlay.parentElement === document.body,
    ovCss: (() => { const cs = getComputedStyle(overlay); return { top: cs.top, bottom: cs.bottom, height: cs.height, margin: cs.margin, transform: cs.transform, animation: cs.animationName, zoom: cs.zoom, display: cs.display }; })(),
    bodyMargin: getComputedStyle(document.body).margin,
    htmlMargin: getComputedStyle(document.documentElement).margin,
    bodyPad: getComputedStyle(document.body).padding,
    scrollY: window.scrollY,
    vvOffsetTop: window.visualViewport ? window.visualViewport.offsetTop : null,
  };
})()`;

(async () => {
  if (!EDGE) {
    console.error('Microsoft Edge not found; this check drives it.');
    process.exit(2);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-'));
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
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: W,
    height: H,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1600);
  await cdp.evaluate('localStorage.clear(); "cleared"');
  await cdp.send('Page.navigate', { url: URL });

  // Wait for the shell, then take the planner — which is where the guide opens.
  for (let i = 0; i < 60; i++) {
    const ready = await cdp
      .evaluate("document.readyState === 'complete' && document.querySelectorAll('button').length > 10")
      .catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button, a')].find((x) =>
      ((x.getAttribute('aria-label') || x.textContent || '').trim()).toLowerCase().includes('planner'));
    if (b) b.click();
    return Boolean(b);
  })()`);

  // The guide mounts after the planner; wait for the dim rather than sleeping.
  let info = { found: false };
  for (let i = 0; i < 40; i++) {
    info = await cdp.evaluate(MEASURE);
    if (info.found) break;
    await sleep(200);
  }

  /**
   * And wait for its entrance to finish.
   *
   * The overlay animates in with the app's own `fadeIn` keyframes, which start at
   * `translateY(8px)`. Measured mid-animation it sits eight pixels down and leaves a
   * bright line at the top — a measurement artefact, not a layout bug, and exactly
   * the kind that sends the next person chasing nothing.
   */
  for (let i = 0; i < 40; i++) {
    const settled = await cdp
      .evaluate(
        "document.getAnimations().every((a) => a.playState !== 'running' || (a.effect?.getComputedTiming?.().endTime ?? 0) === 0)"
      )
      .catch(() => true);
    if (settled) break;
    await sleep(100);
  }
  info = await cdp.evaluate(MEASURE);

  const out = path.resolve('tools/.out/onboarding.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));

  cdp.close();
  edge.kill();
  await sleep(400);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* the OS clears %TEMP% */
  }

  console.log('\nFirst-run setup guide\n');
  if (!info.found) {
    console.log('  FAIL  the guide did not open on a fresh profile');
    process.exit(1);
  }

  const { overlay, probe, card, viewport, culprit, inBody } = info;
  const covers =
    overlay.top <= 0 &&
    overlay.left <= 0 &&
    overlay.top + overlay.h >= viewport.h &&
    overlay.left + overlay.w >= viewport.w;
  const probeCovers = probe.h >= viewport.h && probe.w >= viewport.w;
  const cardFits = card
    ? card.top >= 0 && card.left >= 0 && card.top + card.h <= viewport.h && card.left + card.w <= viewport.w
    : false;

  const ok = (v) => (v ? 'ok  ' : 'FAIL');
  console.log(`  ${ok(covers)} the dim covers the window`);
  console.log(`        dim ${overlay.w}x${overlay.h} at (${overlay.left},${overlay.top}), window ${viewport.w}x${viewport.h}`);
  console.log(`  ${ok(probeCovers)} a fresh fixed box fills the window`);
  console.log(`        ${probe.w}x${probe.h}`);
  console.log(`  ${ok(cardFits)} the guide itself fits inside the window`);
  if (card) console.log(`        card ${card.w}x${card.h} at (${card.left},${card.top})`);
  console.log(`  ${ok(inBody)} it is rendered at the top of the document, not inside the page`);
  if (culprit) console.log(`  note  containing block from: ${culprit.cls} (${culprit.why})`);
  console.log(`  note  overlay css ${JSON.stringify(info.ovCss)}`);
  console.log(`  note  body margin=${info.bodyMargin} html margin=${info.htmlMargin} pad=${info.bodyPad} scrollY=${info.scrollY} vvTop=${info.vvOffsetTop}`);
  console.log(`  shot  ${path.relative(process.cwd(), out)}`);

  const pass = covers && probeCovers && cardFits;
  console.log(pass ? '\n  PASS\n' : '\n  FAIL — part of the window is not dimmed\n');
  process.exit(pass ? 0 : 1);
})().catch((err) => {
  console.error(`Could not run the onboarding check: ${err.message}`);
  process.exit(2);
});
