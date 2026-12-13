/**
 * The app with nothing in it.
 *
 * Every other harness seeds a full diary, because a screenshot of an empty product
 * proves nothing. But the first run *is* empty, and an empty product is where a
 * store selector that assumes a record, a `Math.max` over nothing, or a date
 * formatter handed `undefined` turns into a blank window — the worst possible first
 * impression, and invisible to every test that starts from data.
 *
 * So: wipe local storage, reload, and visit all fourteen screens looking for a
 * throw, a blank screen, or the words a broken render leaks onto the page.
 *
 *   node tools/checks/check-cold-start.cjs
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { VIEWS } = require('../lib/seed.cjs');

const root = path.resolve(__dirname, '..', '..');
const URL = process.env.THETODO_URL || 'http://localhost:5173/';
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { STUB } = require('../lib/tauri-stub.cjs');

(async () => {
  if (!EDGE) {
    console.error('Microsoft Edge not found; this check drives it.');
    process.exit(2);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cold-start-'));
  const edge = spawn(EDGE, [
    '--headless=new',
    '--remote-debugging-port=9336',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    'about:blank',
  ]);

  const cdp = await (async () => {
    for (let i = 0; i < 60; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:9336/json/list')).json();
        const page = list.find((t) => t.type === 'page');
        if (page) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((r, j) => {
            ws.addEventListener('open', r, { once: true });
            ws.addEventListener('error', j, { once: true });
          });
          let id = 0;
          const waiting = new Map();
          const events = [];
          ws.addEventListener('message', (e) => {
            const m = JSON.parse(e.data);
            if (m.id && waiting.has(m.id)) {
              waiting.get(m.id)(m.result);
              waiting.delete(m.id);
            } else if (m.method) events.push(m);
          });
          const send = (method, params = {}) =>
            new Promise((res) => {
              const i = ++id;
              waiting.set(i, res);
              ws.send(JSON.stringify({ id: i, method, params }));
            });
          const evaluate = async (expression) => {
            const r = await send('Runtime.evaluate', {
              expression,
              returnByValue: true,
              awaitPromise: true,
            });
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
            return r.result?.value;
          };
          return { send, evaluate, events, close: () => ws.close() };
        }
      } catch {
        /* not up yet */
      }
      await sleep(300);
    }
    throw new Error('Could not attach to the browser.');
  })();

  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1500);

  // Installed for every document, not once per page: this check reloads between
  // screens, and a stub that only lives in the first document leaves the rest
  // without a Tauri to talk to.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.evaluate('localStorage.clear(); "cleared"');
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1800);

  const bad = [];
  for (const [name, view] of Object.entries(VIEWS)) {
    cdp.events.length = 0;
    // A fresh page per screen: SilentBoy hides the sidebar, so one visit makes the
    // next three unreachable and the failure reads as a broken screen.
    await cdp.send('Page.navigate', { url: URL });
    // Wait for the shell rather than guessing: a fixed delay that is 100 ms short
    // reads as "cannot reach the screen" and looks like a broken app.
    for (let i = 0; i < 60; i++) {
      const ready = await cdp.evaluate(
        "document.readyState === 'complete' && document.querySelectorAll('button').length > 10"
      ).catch(() => false);
      if (ready) break;
      await sleep(150);
    }
    await sleep(300);
    const clicked = await cdp.evaluate(`(() => {
      const nodes = [...document.querySelectorAll('button, a')];
      const label = (b) => ((b.getAttribute('aria-label') || b.textContent || '') + ' ' + (b.getAttribute('title') || '')).trim();
      const want = ${JSON.stringify(view.nav ?? 'Focus Mode')};
      const hit = nodes.find((b) => label(b).toLowerCase().includes(want.toLowerCase()));
      if (!hit) return false;
      hit.click();
      return true;
    })()`);
    await sleep(900);

    const text = await cdp.evaluate('document.body.innerText || ""');
    const threw = cdp.events
      .filter((e) => e.method === 'Runtime.exceptionThrown')
      .map((e) => (e.params.exceptionDetails.exception?.description || '').split('\n')[0]);

    const shown = text.replace(/\s+/g, ' ').trim();
    const problems = [];
    if (!clicked) problems.push('could not reach it');
    if (threw.length) problems.push(`threw: ${threw[0].slice(0, 120)}`);
    if (shown.length < 30) problems.push('rendered almost nothing');
    // The fingerprints of a render handed a missing record.
    for (const word of ['undefined', 'NaN', '[object Object]', 'Invalid Date']) {
      if (shown.includes(word)) problems.push(`printed "${word}"`);
    }
    if (problems.length) bad.push({ name, problems, shown: shown.slice(0, 100) });
  }

  cdp.close();
  edge.kill();
  await sleep(400);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* the OS clears %TEMP% */
  }

  console.log(`\nCold start — every screen with nothing stored\n`);
  for (const b of bad) {
    console.log(`  FAIL  ${b.name}`);
    for (const p of b.problems) console.log(`          ${p}`);
    console.log(`          on screen: "${b.shown}"`);
  }
  const total = Object.keys(VIEWS).length;
  if (bad.length === 0) {
    console.log(`  all ${total} screens open cleanly with no data\n`);
  } else {
    console.log(`  ${bad.length} of ${total} screens did not\n`);
  }
  process.exit(bad.length ? 1 : 0);
})().catch((err) => {
  console.error(`Could not run the cold-start check: ${err.message}`);
  process.exit(2);
});
