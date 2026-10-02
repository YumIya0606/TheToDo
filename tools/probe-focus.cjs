const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Focus mode, driven and inspected.
 *
 * The shader on its own renders correct colours — verified by
 * `probe-water-pixels.cjs` — so a white circle in the app means something *around*
 * the shader is painting. This enters focus mode the way a person would, then asks
 * the page what is actually there: what size the canvas ended up, whether anything
 * was drawn into it, and which element covers the middle.
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const PORT = 9850 + (process.pid % 120);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-probe-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.VITE_URL || 'http://localhost:5173/';

const STUB = `
(() => {
  const answers = {};
  const ok = (v) => JSON.stringify(v ?? null);
  const noop = () => Promise.resolve();
  window.__TAURI_INTERNALS__ = {
    invoke(cmd) {
      if (cmd in answers) return Promise.resolve(answers[cmd]);
      if (cmd === 'engine_alive') return Promise.resolve(false);
      return Promise.reject(new Error('probe: no stub for ' + cmd));
    },
    transformCallback(cb) { const id = Math.random(); window['_' + id] = cb; return id; },
    metadata: { currentWindow: { label: 'main' } },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: noop };
  window.__TAURI__ = window.__TAURI__ || {};
  window.__TAURI__.event = { listen: () => Promise.resolve(() => {}), emit: noop };
  window.__TAURI__.core = { invoke: window.__TAURI_INTERNALS__.invoke };
  window.__TAURI__.webview = { getCurrentWebview: () => ({ emit: noop }) };
  window.__TAURI__.webviewWindow = { getCurrentWebview: () => ({ emit: noop }) };
})();
`;

async function main() {
  if (!EDGE) {
    console.error('Edge not found');
    process.exit(2);
  }
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run',
      '--use-angle=swiftshader',
      '--window-size=1000,900',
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
      errors.push(
        m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text
      );
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      waiting.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
      setTimeout(() => waiting.has(i) && (waiting.delete(i), reject(new Error('timeout'))), 30000);
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await send('Page.navigate', { url: URL });

  // Wait for the app, then enter focus mode the way the student does.
  for (let i = 0; i < 40; i++) {
    if (await evaluate(`document.querySelectorAll('button').length > 10`)) break;
    await sleep(500);
  }
  await sleep(1200);

  /**
   * Seed some study time, so the circle has water in it.
   *
   * At zero minutes the waterline is a sliver at the very bottom of the circle and
   * the screen looks almost empty — which is correct, but it means a screenshot of
   * the default state cannot tell you whether the shader works. Half an hour in,
   * it either looks like water or it does not.
   */
  const seeded = await evaluate(`
    (() => {
      const day = (() => {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      })();
      localStorage.setItem('thetodo-focus-storage', JSON.stringify({
        state: {
          studyAnalytics: { [day]: { 'AL Physics': 45 * 60 } },
          dailyGoalMinutes: 120, derivedGoalMinutes: 120, goalOverrides: {},
          selectedSubject: 'AL Physics',
        },
        version: 2,
      }));
      return true;
    })()
  `);
  await sleep(600);
  await send('Page.navigate', { url: URL });
  for (let i = 0; i < 40; i++) {
    if (await evaluate(`document.querySelectorAll('button').length > 10`)) break;
    await sleep(500);
  }
  await sleep(1200);

  const clicked = await evaluate(`
    (() => {
      const b = [...document.querySelectorAll('button')]
        .find((x) => (x.getAttribute('aria-label') || '') === 'Focus Mode');
      if (!b) return false;
      b.click();
      return true;
    })()
  `);
  // Long enough for a few frames at the idle rate, so the water is drawn.
  await sleep(3000);

  /**
   * Start a session, because that is the only way to see the water.
   *
   * The circle fills with the progress of the *current session's hour*, not the
   * day's total — so with no session running it is empty by design, and a
   * screenshot of that state cannot tell you whether the shader draws anything at
   * all. This is the state where it either looks like water or it does not.
   */
  const started = await evaluate(`
    (() => {
      const b = [...document.querySelectorAll('button')]
        .find((x) => /^Start Focus$/.test((x.textContent || '').trim()));
      if (!b) return false;
      b.click();
      return true;
    })()
  `);
  // The clock has to pass a minute for the hour-glass to hold any water.
  await sleep(4000);

  console.log('\nFocus mode, inspected\n');
  console.log('  clicked the Focus Mode button:', clicked);
  console.log('  clicked Start Focus:', started);

  /**
   * Look at the water at a level you would actually see.
   *
   * The level is the progress of the current session's hour, so a session four
   * seconds old fills the circle by a tenth of a percent — which shows a flat dark
   * disc and tells you nothing about whether the water looks like water. Waiting an
   * hour is not an option, so the height is set directly: this is checking the
   * rendering, which is the part in question.
   */
  const LEVEL = Number(process.env.WATER_LEVEL || 55);
  const forced = await evaluate(`
    (() => {
      // React owns this element's inline height and re-applies it on every tick,
      // which is once a second — so a plain assignment lasts about a frame.
      // 'important' beats an inline style, which is the only way to hold it.
      const water = [...document.querySelectorAll('div')].find(
        (d) => d.style.height && d.style.transition);
      if (!water) return 'no water element';
      water.style.setProperty('height', '${LEVEL}%', 'important');
      return true;
    })()
  `);
  console.log('  forced the level to', LEVEL + '%:', forced);
  await sleep(900);
  console.log('  view:', await evaluate(`document.querySelector('[data-view]')?.getAttribute('data-view')`));
  console.log('');

  const report = await evaluate(`
    (() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) return { error: 'no canvas is rendered at all' };

      const rect = canvas.getBoundingClientRect();
      const gl = canvas.getContext('webgl');
      const attrs = canvas.getAttribute('style') || '';
      const cs = getComputedStyle(canvas);
      const parent = canvas.parentElement;
      const pcs = parent ? getComputedStyle(parent) : null;

      // What is painted where the middle of the circle is?
      const midX = rect.left + rect.width / 2;
      const midY = rect.top + rect.height / 2;
      const stack = document.elementsFromPoint(midX, midY).map((e) => {
        const s = getComputedStyle(e);
        return e.tagName.toLowerCase() +
          (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').slice(0,3).join('.') : '') +
          ' bg=' + (s.backgroundColor || 'none');
      });

      let pixels = null;
      try {
        const w = canvas.width, h = canvas.height;
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let painted = 0, white = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] > 8) painted++;
          if (px[i] > 240 && px[i+1] > 240 && px[i+2] > 240 && px[i+3] > 8) white++;
        }
        pixels = { w, h, painted, white, total: w * h };
      } catch (e) { pixels = { error: String(e) }; }

      return {
        canvas: { w: canvas.width, h: canvas.height,
                  css: rect.width + 'x' + rect.height, className: canvas.className },
        computed: { background: cs.backgroundColor, imageRendering: cs.imageRendering,
                    opacity: cs.opacity, filter: cs.filter },
        parentBackground: pcs ? pcs.backgroundColor : null,
        contextLost: gl ? gl.isContextLost() : 'no context',
        pixels,
        stack,
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        visibility: document.visibilityState,
      };
    })()
  `);

  console.log(JSON.stringify(report, null, 2));

  /**
   * Read the pixel the student actually sees.
   *
   * `readPixels` returns nothing useful here: without `preserveDrawingBuffer` the
   * drawing buffer is cleared once it has been composited, so it reads as empty
   * whether or not anything was drawn. A screenshot of the page is the only honest
   * way to answer "is the circle blue or is it white", which is the whole question.
   */
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  // Written outside the temp profile, which this script deletes on the way out.
  const out = path.join(process.cwd(), 'tools', 'focus-check.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));

  const centre = await evaluate(`
    (() => {
      const c = document.querySelector('canvas');
      const r = c.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.75) };
    })()
  `);
  console.log(`\n  screenshot: ${out}`);
  console.log(`  circle centre sampled at ${centre.x},${centre.y}`);

  if (errors.length) {
    console.log('\n  page errors:');
    for (const e of errors.slice(0, 4)) console.log('   ', String(e).slice(0, 200));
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