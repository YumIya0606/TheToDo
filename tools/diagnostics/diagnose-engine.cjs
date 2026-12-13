const { spawn } = require('node:child_process');

/**
 * Ask the running app why its reading engine is not starting, and how long each
 * step takes.
 *
 * `useEngineAutostart` swallows whatever goes wrong into a state change, which is
 * right for a student and useless for a fault: the reason never leaves the
 * component, and neither does the time it spent. This drives the app's own webview
 * over WebView2's remote debugging port and calls the same Tauri commands one at a
 * time, printing as it goes, so the first slow step is obvious.
 *
 * The timing is the point. The engine boots in about a second — measured cold from
 * a terminal — so a long wait is not the engine being slow to start, it is
 * something in front of the launch never getting there.
 *
 * Usage:  node tools/diagnose-engine.cjs [port]
 */

const PORT = Number(process.argv[2] || 9333);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Never hang: every step gets its own deadline and reports if it used it. */
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    sleep(ms).then(() => ({ __timeout: `no answer in ${ms}ms` })),
  ]).then((r) => {
    if (r && r.__timeout) console.log(`      !! ${label}: ${r.__timeout}`);
    return r;
  });
}

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) {
    console.error('no page target — is the app running with remote debugging?');
    process.exit(2);
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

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
      setTimeout(() => waiting.has(i) && (waiting.delete(i), reject(new Error(method + ' timed out'))), 20000);
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) return { fail: r.exceptionDetails.exception?.description || 'threw' };
    return r.result.value;
  };

  await send('Runtime.enable');

  console.log('\n  asking the running app, one command at a time\n');

  const invoke = (cmd, args = {}) =>
    evaluate(
      `(async () => {
        const t0 = performance.now();
        try {
          const v = await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)});
          return { ok: v, ms: Math.round(performance.now() - t0) };
        } catch (e) {
          return { fail: String(e && e.message ? e.message : e), ms: Math.round(performance.now() - t0) };
        }
      })()`
    );

  const steps = [
    ['engine_alive', {}, 'is anything listening on the port?'],
    ['engine_data_dir', {}, 'where does the app think the data is?'],
    ['engine_schedule_path', {}, 'where does it think the export is?'],
    ['engine_bundle_path', {}, 'where does it think the engine bundle is?'],
  ];

  for (const [cmd, args, why] of steps) {
    const r = await withTimeout(invoke(cmd, args), 30000, cmd);
    console.log(`  ${cmd.padEnd(24)} ${why}`);
    console.log(`      ${JSON.stringify(r).slice(0, 320)}`);
  }

  const bundle = await withTimeout(invoke('engine_bundle_path'), 30000, 'bundle');
  const dir = await withTimeout(invoke('engine_data_dir'), 30000, 'dir');

  if (bundle && bundle.ok && dir && dir.ok) {
    console.log('\n  launching the engine directly, so its own error is what prints\n');
    const r = await withTimeout(
      invoke('engine_launch', { enginePath: bundle.ok, port: 5188, dataDir: dir.ok }),
      40000,
      'engine_launch'
    );
    console.log(`      ${JSON.stringify(r).slice(0, 400)}`);
    console.log(`      then alive: ${JSON.stringify(await withTimeout(invoke('engine_alive'), 15000, 'alive'))}`);
  } else {
    console.log('\n  cannot launch: the path commands did not both succeed');
  }

  console.log('');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});