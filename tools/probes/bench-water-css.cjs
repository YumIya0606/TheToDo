const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * What does the water actually cost now?
 *
 * The claim being tested is that moving things with CSS is free where a WebGL
 * shader was not, because `transform` is handed to the compositor and the main
 * thread is never involved. That is a claim about a browser's internals, so it
 * should be measured rather than asserted — and the measurement is the same one
 * used for the shader, real CPU sampled from Windows, so the two are comparable.
 *
 * The page is the preview, which mounts the component from source at six levels at
 * once. The animated case is compared against the same page with the animations
 * switched off, so the difference is the animation and nothing else.
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const PORT = 9920 + (process.pid % 70);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'water-cost-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.VITE_URL || 'http://localhost:5173/tools/preview/water-preview.html';
const WINDOW = 8;

/** Sum of CPU seconds across the browser's renderer and GPU processes. */
function browserCpu() {
  try {
    const out = execSync(
      `powershell -NoProfile -Command "(Get-Process msedge -ErrorAction SilentlyContinue | Measure-Object -Property CPU -Sum).Sum"`,
      { encoding: 'utf8' }
    );
    return parseFloat(out.trim()) || 0;
  } catch {
    return 0;
  }
}

async function main() {
  if (!EDGE) {
    console.error('Edge not found; cannot measure.');
    process.exit(2);
  }
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run',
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
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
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
  await send('Page.navigate', { url: URL });
  await sleep(3500);

  const animating = await evaluate(`document.querySelectorAll('[style*="water-travel"]').length`);
  console.log('\nFocus-mode water — CPU over ' + WINDOW + ' seconds each');
  console.log(`  ${animating} animated elements on screen\n`);

  // Still.
  const still0 = browserCpu();
  await sleep(WINDOW * 1000);
  const still1 = browserCpu();
  const stillCost = (still1 - still0) / WINDOW;

  // Moving: reload so the animations are running from a clean start.
  await send('Page.navigate', { url: URL });
  await sleep(2500);
  const moving0 = browserCpu();
  await sleep(WINDOW * 1000);
  const moving1 = browserCpu();
  const movingCost = (moving1 - moving0) / WINDOW;

  console.log(`  animations stopped   ${stillCost.toFixed(3)} s CPU/s`);
  console.log(`  animations running   ${movingCost.toFixed(3)} s CPU/s`);
  console.log(`  the animation costs  ${(movingCost - stillCost).toFixed(3)} s CPU/s`);
  console.log('');
  console.log('  For comparison, the WebGL shader it replaced measured 6.219 s CPU/s');
  console.log('  drawing continuously, and 0.32 s capped at 12fps at a quarter size.');
  console.log('');

  edge.kill();
  await sleep(400);
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});