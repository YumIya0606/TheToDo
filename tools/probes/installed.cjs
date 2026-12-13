/**
 * Measure the *installed* app, not a browser pretending to be it.
 *
 * The browser probes are fast and cover the screens, but they run the source
 * through Vite with a Tauri stub. This attaches to the real WebView2 process of
 * the built application and asks it the same questions, so anything that only
 * fails in the packaged app — a CSP that blocks a stylesheet, a permission that
 * was dropped, a production-only bundle difference — shows up here.
 *
 * Usage:
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333" \
 *     ./src-tauri/target/release/thetodo.exe &
 *   node tools/probes/installed.cjs
 *
 *   node tools/probes/installed.cjs --health
 *   node tools/probes/installed.cjs --zoom=1.3      # also check the interface scale
 *   node tools/probes/installed.cjs --shot=tools/shots/_installed.png
 *
 * Note on capturing: `PrintWindow` on a WebView2 window returns an image scaled by
 * the display's device pixel ratio and then cropped to the window's logical size,
 * so a 1280x800 window at 125% yields a picture whose right edge is missing. That
 * is the capture, not the layout — which is exactly the wrong conclusion to reach
 * about a release. This uses `Page.captureScreenshot` inside the page instead.
 */
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.WEBVIEW2_DEBUG_PORT || 9333);
const args = process.argv.slice(2);
const flag = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=')[1] : d;
};
const ZOOM = flag('zoom', null);
const SHOT = flag('shot', null);
const HEALTH = args.includes('--health');

/**
 * The main window, not the overlay.
 *
 * A packaged build serves the front end from `http://tauri.localhost/`; a binary
 * from a bare `cargo build --release` has no embedded assets and points at the Vite
 * dev server instead. Both are the main window, so match either and skip the
 * overlay's `#/quick-capture` document.
 */
async function pickTarget() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((t) => t.type === 'page');
  const page = pages.find((t) => t.url === 'http://tauri.localhost/') || pages.find((t) => !t.url.includes('#/'));
  if (!page) {
    throw new Error(
      `No WebView2 window on port ${PORT}. Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=${PORT}".`
    );
  }
  return page;
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', () => j(new Error('could not attach to the webview')), { once: true });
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
  return { send, close: () => ws.close() };
}

const MEASURE = `(() => {
  const de = document.documentElement;
  const main = document.querySelector('main');
  const shell = document.querySelector('#root > div');
  const offscreen = [];
  for (const el of document.querySelectorAll('main *')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > innerWidth + 1) {
      offscreen.push((el.innerText || el.tagName).replace(/\\s+/g, ' ').slice(0, 40) + ' right=' + Math.round(r.right));
    }
  }
  return {
    viewport: innerWidth + 'x' + innerHeight,
    dpr: window.devicePixelRatio,
    documentOverflow: de.scrollWidth > de.clientWidth + 1,
    documentScrollWidth: de.scrollWidth,
    shellWidth: shell ? Math.round(shell.getBoundingClientRect().width) : null,
    mainOverflow: main ? main.scrollWidth > main.clientWidth + 1 : null,
    offscreen: offscreen.slice(0, 8),
    uiScale: (JSON.parse(localStorage.getItem('thetodo-settings') || '{}') || {}).state?.uiScale ?? null,
    text: (document.body.innerText || '').slice(0, 160).replace(/\\s+/g, ' '),
  };
})()`;

(async () => {
  const target = await pickTarget();
  const cdp = await connect(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  if (HEALTH) {
    const r = await cdp.send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
    const m = r.result.value;
    const bad = m.documentOverflow || m.mainOverflow || m.offscreen.length > 0;
    console.log(`\nInstalled app — ${m.viewport} at dpr ${m.dpr}, interface scale ${m.uiScale}`);
    console.log(`  document overflow: ${m.documentOverflow} (scrollWidth ${m.documentScrollWidth})`);
    console.log(`  main pane overflow: ${m.mainOverflow}`);
    console.log(`  off-screen elements: ${m.offscreen.length}`);
    for (const o of m.offscreen) console.log(`    - ${o}`);
    console.log(`  first text: "${m.text}"`);
    console.log(bad ? '\n  FAIL — something does not fit its window.\n' : '\n  PASS — everything fits.\n');
    cdp.close();
    process.exit(bad ? 1 : 0);
  }

  if (ZOOM) {
    await cdp.send('Runtime.evaluate', {
      expression: `document.documentElement.style.zoom = '${ZOOM}'`,
    });
    const r = await cdp.send('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
    const m = r.result.value;
    const bad = m.documentOverflow || m.offscreen.length > 0;
    console.log(`\nInstalled app at interface scale ${ZOOM} — ${m.viewport}`);
    console.log(`  document overflow: ${m.documentOverflow}, off-screen: ${m.offscreen.length}`);
    for (const o of m.offscreen) console.log(`    - ${o}`);
    console.log(bad ? '  FAIL\n' : '  PASS\n');
    // Leave the app as it was found.
    await cdp.send('Runtime.evaluate', { expression: `document.documentElement.style.zoom = '1'` });
    cdp.close();
    process.exit(bad ? 1 : 0);
  }

  if (SHOT) {
    const out = path.resolve(SHOT);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(`  ${path.relative(process.cwd(), out)}`);
    cdp.close();
    process.exit(0);
  }

  console.error('Nothing to do. Pass --health, --zoom=<n> or --shot=<path>.');
  cdp.close();
  process.exit(2);
})().catch((err) => {
  console.error(`Could not reach the installed app: ${err.message}`);
  process.exit(2);
});
