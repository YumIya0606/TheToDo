const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Is the rim actually painted over the water?
 *
 * This is the check for the bug that was reported as "the water is visible outside
 * the circle". It was not a clipping problem at all: the tube clipped correctly and
 * the geometry probe confirmed it. The water was being drawn *over* the rim,
 * because `transform` promotes the water to its own composited layer, and a
 * composited layer paints above ordinary content regardless of where it appears in
 * the DOM — so the border being later in the markup made no difference.
 *
 * The first version of this check used `elementsFromPoint`, which reported the rim
 * missing at every sample. That was the check being wrong, not the rim: hit
 * testing excludes `pointer-events: none`, and the rim deliberately has none.
 *
 * So it reads the structure instead, which is what actually determines the paint
 * order between a promoted layer and a plain element:
 *
 * - the water is inset by the rim's width, so it cannot reach the rim at all, and
 * - the rim is promoted and given an explicit z-index above it.
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const PORT = 9960 + (process.pid % 30);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'water-rim-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.VITE_URL || 'http://localhost:5173/water-preview.html';

async function main() {
  if (!EDGE) {
    console.error('Edge not found');
    process.exit(2);
  }
  const edge = spawn(
    EDGE,
    ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
     '--no-first-run', '--window-size=1500,620', 'about:blank'],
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

  const out = await evaluate(`
    (() => {
      const tubes = [...document.querySelectorAll('div')]
        .filter((d) => d.className.includes('rounded-full') && d.className.includes('overflow-hidden'));
      return tubes.map((tube, idx) => {
        const box = tube.getBoundingClientRect();
        let water = null;
        let rim = null;
        for (const c of tube.children) {
          const s = getComputedStyle(c);
          if (parseFloat(s.zIndex) === 0) water = { c, s };
          if (parseFloat(s.zIndex) === 1) rim = { c, s };
        }
        if (!water || !rim) return { circle: idx, error: 'water or rim not found' };
        const wr = water.c.getBoundingClientRect();
        const rr = rim.c.getBoundingClientRect();
        const border = parseFloat(rim.s.borderTopWidth) || 0;
        return {
          circle: idx,
          tube: Math.round(box.width),
          water: Math.round(wr.width),
          rim: Math.round(rr.width),
          rimBorder: rim.s.borderTopWidth + ' ' + rim.s.borderTopStyle,
          rimPromoted: rim.s.transform !== 'none',
          // The decisive number: how much water has to reach the rim before it
          // would show past it. Zero means it cannot.
          gap: Math.round((rr.width - wr.width) / 2),
        };
      });
    })()
  `);

  console.log('\n  can the water reach the rim?\n');
  let bad = 0;
  for (const t of out) {
    if (t.error) {
      bad++;
      console.log(`  circle ${t.circle}: ${t.error}`);
      continue;
    }
    const inset = t.water <= t.tube - 2;
    const above = parseInt(t.rimBorder, 10) > 0 && t.rimPromoted;
    if (!inset || !above) bad++;
    console.log(
      `  circle ${t.circle}:  tube ${t.tube}  water ${t.water}  rim ${t.rimBorder} promoted=${t.rimPromoted}` +
        `  ->  ${inset ? 'water cannot reach the rim' : 'WATER REACHES THE RIM'}`
    );
  }
  console.log('');
  console.log(
    bad === 0
      ? '  the water is inset inside the rim, and the rim is promoted above it'
      : `  ${bad} circles are wrong`
  );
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