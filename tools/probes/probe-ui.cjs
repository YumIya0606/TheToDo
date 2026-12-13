const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Drive the running app in a real browser engine and read the DOM back.
 *
 * Why this exists: a Tauri window is a WebView2 surface, and `PrintWindow` on one
 * returns black or a cropped image, so there is no way to screenshot this app from
 * outside. That left every UI claim resting on a clean typecheck, which is not
 * evidence — a screen can typecheck perfectly and render nothing.
 *
 * So this launches Edge, stubs the Tauri IPC layer before any app code runs, and
 * then asks the page what it actually rendered. The stub is the important part:
 * outside Tauri every `invoke` throws, which is why the views would not even mount
 * in a plain browser. Answering the commands instead means the real components run
 * with real data.
 *
 * Usage:  node tools/probe-ui.cjs [viewName ...]
 *         VITE_URL=http://localhost:5173 node tools/probe-ui.cjs
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const URL = process.env.VITE_URL || 'http://localhost:5173/';
const PORT = 9222 + (process.pid % 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Answers for the handful of Tauri commands the app actually calls on load. */
const STUB = `
(() => {
  const ok = (v) => JSON.stringify(v ?? null);
  const dataDir = ${JSON.stringify(
    path.join(process.env.APPDATA || os.homedir(), 'ClassRadar', 'data')
  )};
  const schedulePath = dataDir + '\\\\schedule.json';

  // A schedule export shaped exactly like the engine's, so the Classes screen
  // renders real content rather than an empty state. The count keys and the notes
  // array are taken from the engine's own export type — a stub that omits a field
  // the screen reads makes the harness lie about the product.
  const events = [
    // No end time, because that is what a real export looks like: 22 of 22 events
    // from the engine carried endTime: null, and a stub that always had one hid the
    // fact that "Add to Planner" never rendered at all.
    { id: 1, subject: 'physics', classType: 'paper', title: '2027 Physics Paper 02',
      date: '2026-10-03', startTime: '07:00', endTime: null, status: 'scheduled',
      isFullSyllabus: true, note: 'Attempt all questions.', action: 'Attempt the paper',
      urgency: 'high', confidence: 0.9, links: [{ kind: 'zoom', url: 'https://zoom.us/j/1' }], sources: [] },
    // With a range, so the time column is exercised at its widest and the status has
    // a value that needs translating.
    { id: 2, subject: 'physics', classType: 'theory', title: 'Physics Theory Class',
      date: '2026-10-02', startTime: '15:00', endTime: '19:00', status: 'rescheduled',
      isFullSyllabus: false, note: '', action: null, urgency: 'normal', confidence: 0.9,
      links: [], sources: [] },
  ];
  const exportData = {
    generatedAt: Date.now(),
    generatedAtIso: new Date().toISOString(),
    timezone: 'Asia/Colombo',
    range: { from: '2026-10-01', to: '2026-10-14' },
    counts: { events: 2, upcoming: 2, boosterPosts: 1, links: 1, messages: 1302, understood: 1180 },
    events,
    boosterPlan: [{ kind: 'theory', tute: 'Sound Intensity', episode: 307, questions: [22, 27, 30],
      questionCount: 3, headline: 'Physics theory questions assigned', original: 'Sinhala text',
      postedAt: '2026-10-01', confidence: 0.9, links: [] }],
    notes: [],
  };

  const answers = {
    engine_alive: true,
    engine_data_dir: dataDir,
    engine_schedule_path: schedulePath,
    engine_bundle_path: 'D:/PROJECTS/TheToDo/test/engine/dist/server-launcher.cjs',
    engine_log_tail: '',
    read_classradar_schedule: JSON.stringify(exportData),
    engine_credentials: JSON.stringify({ configured: true, source: 'settings file',
      apiId: '317…', apiHash: '4ebd…f5cb', file: dataDir + '/telegram-credentials.json' }),
    engine_state: { mode: 'mtproto', authenticated: true, mtprotoConfigured: true,
      sessionStored: true, providerReady: true, pendingAnalysis: 0,
      settings: { provider: 'nvidia', model: 'nvidia/nemotron-3-super-120b-a12b' },
      channels: [] },
    engine_channels: [
      { id: 1, username: 'RD27T', title: '2027 THEORY | COMBINED MATHS', subject: 'combined_maths',
        teacher: 'Ruwan Darshana', kind: 'theory', accent: '#3b82f6', enabled: 1,
        last_sync_at: Date.now(), last_scanned_id: 2490, member_count: 12700 },
      { id: 4, username: 'DU27T', title: '2027 Physics Theory', subject: 'physics',
        teacher: 'Dr Darshana Ukuwela', kind: 'theory', accent: '#6366f1', enabled: 1,
        last_sync_at: Date.now(), last_scanned_id: 3336, member_count: null },
    ],
    engine_channel_stats: { '1': { id: 1, messages: 700, understood: 640, rulesOnly: 60, failed: 0,
      oldest: 1, newest: 2, events: 40, links: 300 },
      '4': { id: 4, messages: 602, understood: 540, rulesOnly: 62, failed: 0,
      oldest: 1, newest: 2, events: 30, links: 350 } },
    engine_connections: JSON.stringify([
      { id: 'nvidia', name: 'NVIDIA NIM (free tier)', kind: 'builtin', model: 'nvidia/nemotron-3-super-120b-a12b',
        active: true, requiresKey: true, removable: false,
        keys: [{ id: 'k1', label: 'main', masked: 'nvapi-…', status: 'active', used: 10, ok: 10, coolingDown: false }],
        keySummary: { total: 1, available: 1, rateLimited: 0, invalid: 0 },
        models: [{ id: 'nvidia/nemotron-3-super-120b-a12b' }] },
      { id: 'gemini', name: 'Google Gemini', kind: 'builtin', model: 'gemini-flash-latest',
        active: false, requiresKey: true, removable: false, keys: [],
        keySummary: { total: 0, available: 0, rateLimited: 0, invalid: 0 }, models: [] },
    ]),
  };

  const invoke = (cmd) => {
    // Tauri plugin commands are namespaced, and the event plugin is used by the
    // app shell on every screen.
    if (cmd === 'plugin:event|listen' || cmd === 'plugin:event|unlisten') return Promise.resolve(0);
    if (cmd in answers) return Promise.resolve(answers[cmd]);
    // Anything unstubbed fails loudly rather than resolving silently, so the
    // probe reports what the screen was actually missing.
    return Promise.reject(new Error('probe: no stub for ' + cmd));
  };
  const transformCallback = (cb) => { const id = Math.random(); window['_' + id] = cb; return id; };
  const noop = () => Promise.resolve();

  // The internals object is the real contract: Tauri v2's core module talks to
  // it. Everything else is created defensively, because a stub that throws while
  // installing itself would leave the page with no Tauri at all and every screen
  // would fail for the wrong reason.
  window.__TAURI_INTERNALS__ = { invoke, transformCallback, metadata: { currentWindow: { label: 'main' } } };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: noop };
  window.__TAURI__ = window.__TAURI__ || {};
  window.__TAURI__.event = { listen: () => Promise.resolve(() => {}), emit: noop, TauriEventEmitter: class {} };
  window.__TAURI__.core = { invoke, transformCallback, Channel: class {} };
  window.__TAURI__.webview = { getCurrentWebview: () => ({ emit: noop, label: 'main' }) };
  window.__TAURI__.webviewWindow = { getCurrentWebview: () => ({ emit: noop, label: 'main' }) };
  window.__TAURI__.window = { getCurrentWindow: () => ({ emit: noop, label: 'main' }) };
  window.__TAURI__.path = { appDataDir: () => Promise.resolve(dataDir) };
  window.__TAURI__.notification = { isPermissionGranted: () => Promise.resolve(false), requestPermission: () => Promise.resolve('denied'), sendNotification: noop };
  window.__TAURI__.fs = { readTextFile: () => Promise.reject(new Error('probe: no fs stub')) };
  window.__TAURI__.dialog = { open: () => Promise.resolve(null), save: () => Promise.resolve(null) };
})();
`;

/* ------------------------------------------------------------- CDP glue */

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.waiting.has(id)) {
          this.waiting.delete(id);
          reject(new Error(method + ' timed out'));
        }
      }, 90000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    }
    return r.result.value;
  }
}

/**
 * Attach to a *page* target, not the browser one.
 *
 * `/json/version` hands back the browser-level endpoint, where page domains such
 * as `Page.enable` do not exist — so connecting to it fails on the first
 * command. `/json/list` gives a target with a real page behind it.
 */
async function connect(port) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!page) {
        await sleep(250);
        continue;
      }
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', () => reject(new Error('ws failed')), { once: true });
      });
      return new Cdp(ws);
    } catch {
      await sleep(250);
    }
  }
  throw new Error('could not reach a page target on the debugging port');
}

/* ------------------------------------------------------------------ main */

/**
 * Each view, reached by clicking the sidebar the way a student would.
 *
 * The UI store is not persisted, so seeding localStorage cannot choose a view —
 * and clicking is the more honest test anyway, because it exercises the same
 * navigation the student uses.
 *
 * `ready` is a string that only that screen contains. It exists because waiting on
 * `expect` is unreliable: "Tasks" is also the sidebar's group label, so waiting for
 * it returns instantly and the view has not switched yet.
 */
const VIEWS = {
  settings: { nav: 'Settings', ready: 'Tuition channels',
    expect: [/Settings/, /Tuition channels/, /AI connections/, /Telegram account/, /Planner & study/, /Appearance/, /Notifications/, /Data & backup/, /About/] },
  planner: { nav: 'Planner', ready: 'Subject balance',
    expect: [/Study Planner/, /Free time/, /Study goal/, /The day/, /Subject balance/] },
  list: { nav: 'List View', ready: 'From classes',
    expect: [/Everything/, /From classes/, /Mine/, /Study this on/] },
  classes: { nav: 'Classes', ready: 'Reading engine',
    expect: [/Classes/, /Tuition channels/, /Reading engine/] },
  tags: { nav: 'Tags', ready: 'New tag',
    // The two things that were missing: a way to make a tag, and a View button that
    // does something. Both were broken and neither showed in a typecheck.
    expect: [/Tags/, /New tag/, /View \d+ item/] },
  silentboy: { nav: 'SilentBoy', ready: 'SilentBoy',
    expect: [/SilentBoy/] },
  boosters: { nav: 'Boosters', ready: 'Boosters', expect: [] },
};

/** Poll a page-side condition until it holds, so a slow mount is not a failure. */
async function waitFor(cdp, expression, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.eval(`Boolean(${expression})`)) return true;
    } catch {
      /* the document is mid-navigation; try again */
    }
    await sleep(250);
  }
  console.error(`    (timed out waiting for ${what})`);
  return false;
}

(async () => {
  if (!EDGE) {
    console.error('Edge not found; cannot drive the UI.');
    process.exit(2);
  }
  const wanted = process.argv.slice(2).filter((a) => a in VIEWS);
  const names = wanted.length
    ? wanted
    : ['settings', 'planner', 'list', 'classes', 'tags', 'silentboy'];

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'thetodo-probe-'));
  const edge = spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--window-size=1600,1000',
    'about:blank',
  ], { stdio: 'ignore' });

  const cdp = await connect(PORT);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  // The stub has to be in place before any app module evaluates.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });

  const report = [];
  // Seeded once, on the first load, so every view sees the same timetable and
  // task list. The UI store is not persisted, so the view itself is reached by
  // clicking rather than by seeding.
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1800);
  await cdp.eval(`
    localStorage.setItem('thetodo-planner-storage', ${JSON.stringify(
      JSON.stringify({
        state: {
          commitments: [
            { id: 'a', label: 'Sleep', startTime: '02:00', endTime: '08:00', days: [0,1,2,3,4,5,6] },
            { id: 'b', label: 'Physics Theory Class', startTime: '15:00', endTime: '19:00', days: [4], subject: 'AL Physics' },
            { id: 'c', label: 'Applied Paper Class', startTime: '20:30', endTime: '22:30', days: [4], subject: 'Combined Maths' },
          ],
          reminders: [], enabledSubjects: ['Combined Maths','AL Physics','AL Chemistry','General English'],
          weakSubjects: ['AL Physics'], studyRatio: 0.8, onboarded: true,
        },
        version: 0,
      })
    )});
    localStorage.setItem('thetodo-task-storage', ${JSON.stringify(
      JSON.stringify({
        state: {
          tasks: [
            { id: 't1', title: 'Attempt Paper 02', status: 'todo', priority: 'high',
              category: 'AL Physics', tags: ['class','paper'], origin: 'class',
              relatedClass: '2027 Physics Paper 02', autoSource: 'physics|paper|paper 02|full',
              dueDate: '2026-10-03', completedSubtasks: 0, totalSubtasks: 0,
              createdAt: '', updatedAt: '', description: 'Attempt all questions.' },
            { id: 't2', title: 'Revise oscillations notes', status: 'todo', priority: 'medium',
              category: 'AL Physics', tags: ['own'], origin: 'manual',
              completedSubtasks: 0, totalSubtasks: 0, createdAt: '', updatedAt: '' },
          ],
          scope: 'all', groupByDue: true,
        },
        version: 0,
      })
    )});
    'seeded'
  `);

  for (const name of names) {
    const view = VIEWS[name];

    // Stamp the current document, then navigate. Waiting for the stamp to vanish
    // is how the probe knows it is looking at the *new* page: without it, the
    // mount check can pass against the previous document, and the click that
    // follows lands on an element that is about to be discarded.
    await cdp.eval('window.__probeDoc = 1; "stamped"').catch(() => {});
    await cdp.send('Page.navigate', { url: URL });
    const freshDoc = await waitFor(
      cdp,
      `typeof window.__probeDoc === 'undefined'
         && document.readyState === 'complete'
         && [...document.querySelectorAll('button')].length > 10`,
      15000,
      'a freshly loaded app shell'
    );

    // Click the sidebar entry, which is the only way the view changes.
    const clicked = await cdp.eval(`
      (() => {
        const want = ${JSON.stringify(view.nav)};
        const nodes = [...document.querySelectorAll('button, a')];
        const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
        const hit = nodes.find((b) => label(b).toLowerCase() === want.toLowerCase())
          || nodes.find((b) => label(b).toLowerCase().includes(want.toLowerCase()));
        if (!hit) return { ok: false, labels: nodes.map(label).slice(0, 30) };
        const matched = hit.outerHTML.slice(0, 180);
        hit.click();
        return { ok: true, labels: [], matched };
      })()
    `);

    // Then wait for the view to arrive, so a slow mount is not read as a failure.
    // The view attribute is sampled as we go, so a view that switches and is then
    // reset shows up as a trace rather than as a silent failure.
    const trace = [];
    if (clicked.ok) {
      for (let i = 0; i < 24; i++) {
        const v = await cdp.eval(
          "document.querySelector('[data-view]')?.getAttribute('data-view') ?? 'gone'"
        );
        if (trace[trace.length - 1] !== v) trace.push(v);
        if (new RegExp(view.ready, 'i').test(await cdp.eval('document.body.innerText'))) break;
        await sleep(250);
      }
    }
    const arrived = clicked.ok
      ? new RegExp(view.ready, 'i').test(await cdp.eval('document.body.innerText'))
      : false;

    const text = await cdp.eval('document.body.innerText');
    // The app stamps its current view on the root element, so the probe can tell
    // "the click did not change the view" apart from "the view rendered wrong".
    const onScreen = await cdp.eval(
      "document.querySelector('[data-view]')?.getAttribute('data-view') ?? 'unknown'"
    );
    const missing = !clicked.ok
      ? [`could not click "${view.nav}" — buttons on screen: ${clicked.labels.join(' | ')}`]
      : view.expect.filter((re) => !new RegExp(re.source, 'i').test(text)).map(String);
    if (clicked.ok && !arrived) {
      missing.push(
        `the ${view.nav} view never appeared after clicking. view trace: ${trace.join(' -> ')}. Clicked: ${clicked.matched}`
      );
    }
    const exceptions = cdp.events
      .filter((e) => e.method === 'Runtime.exceptionThrown')
      .map((e) => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    const errors = cdp.events
      .filter((e) => e.method === 'Log.entryAdded' && e.params.entry.level === 'error')
      .map((e) => e.params.entry.text)
      .filter((t) => !/favicon|Download the React DevTools/i.test(t));

    report.push({
      view: name,
      ok: missing.length === 0 && errors.length === 0 && exceptions.length === 0,
      missing,
      freshDoc,
      view: onScreen,
      errors: [...exceptions, ...errors].slice(0, 2),
      chars: text.length,
      // Kept so a failure says what was on screen, not just that words were absent.
      // The ViewBoundary prints the real error, so a crash is legible here.
      sample: text.slice(0, process.env.DUMP === name ? 6000 : 400).replace(/\s+/g, ' '),
    });
    cdp.events.length = 0;
  }

  /* ---------------------------------------------------------------- SilentBoy */

  /**
   * The exit out of SilentBoy, driven the way a student would.
   *
   * This is the one flow the user reported as broken — the pill in the corner did
   * nothing at all, because it toggled a sidebar that is not rendered in that mode.
   * Three ways out are checked, because they can break independently: the on-screen
   * pill, Escape from the writing screen, and Escape from the library.
   */
  const flow = [];
  const step = (name, ok, detail) => flow.push({ name, ok, detail });

  await cdp.send('Page.navigate', { url: URL });
  await waitFor(
    cdp,
    `typeof window.__probeDoc === 'undefined' && [...document.querySelectorAll('button')].length > 10`,
    15000,
    'the app shell'
  );
  const clickText = (re) => cdp.eval(`
    (() => {
      const hit = [...document.querySelectorAll('button, a')].find((b) =>
        new RegExp(${JSON.stringify(re)}, 'i').test((b.getAttribute('aria-label') || b.textContent || '').trim()));
      if (!hit) return false;
      hit.click();
      return true;
    })()
  `);
  const press = (key) => cdp.eval(`
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }))
  `);
  const viewNow = () =>
    cdp.eval("document.querySelector('[data-view]')?.getAttribute('data-view') ?? 'gone'");
  const onScreen = () => cdp.eval('document.body.innerText');

  await clickText('SilentBoy');
  step('SilentBoy opens', (await viewNow()) === 'silentboy', `view=${await viewNow()}`);

  // 1. The pill, which used to toggle a sidebar that is not there.
  const pill = await cdp.eval(`
    (() => {
      const b = [...document.querySelectorAll('button')].find(
        (x) => x.getAttribute('aria-label') === 'Back to Tasks');
      if (!b) return false;
      b.click();
      return true;
    })()
  `);
  await sleep(700);
  const afterPill = await viewNow();
  step('the corner button leaves for Tasks', pill && afterPill === 'list', `view=${afterPill}`);

  // 2. Escape out of the writing screen, then 3. out of SilentBoy.
  await clickText('SilentBoy');
  await sleep(600);

  // Installed before anything can raise a dialog. The confirm on leaving is a real
  // browser prompt, and if the handler is not in place first the dialog blocks the
  // page and the Escape that follows silently does nothing — which looks exactly
  // like a broken exit and is not.
  await cdp.send('Page.setJavaScriptDialogOpeningHandler', { action: 'accept' }).catch(() => {});

  await clickText('New Piece');
  /**
   * Polled, not slept on, and keyed on something only the writing screen has.
   *
   * The first version waited for "esc to leave" — which is on the *library* screen
   * too, so the test could never pass and I nearly "fixed" working code because of
   * it. The word counter only exists while writing, so it actually distinguishes the
   * two. A fixed wait was also flaky, which is worse than no test at all.
   */
  const writingMarker = `/\\d+ words · \\d+ lines/`;
  const gotWriting = await waitFor(cdp, `${writingMarker}.test(document.body.innerText)`, 8000, 'the writing screen');
  step('a new piece opens the writing screen', gotWriting, gotWriting ? '' : 'no writing screen');

  if (gotWriting) {
    await press('Escape');
    const back = await waitFor(
      cdp,
      `!${writingMarker}.test(document.body.innerText)`,
      8000,
      'the library to come back'
    );
    step('Escape leaves the writing screen', back, back ? '' : 'still writing');
  }

  await press('Escape');
  const afterEscape = await waitFor(
    cdp,
    `document.querySelector('[data-view]')?.getAttribute('data-view') === 'list'`,
    8000,
    'the task list'
  ).then(() => viewNow());
  step('Escape from the library leaves SilentBoy', afterEscape === 'list', `view=${afterEscape}`);

  /* ------------------------------------------------------------ command palette */

  /**
   * Ctrl+K, typed into, and run.
   *
   * The search box used to be uncontrolled with no state, so it promised "type a
   * command" and filtered nothing; and it opened on top of open forms, where its
   * actions could discard an edit underneath. Both are checked here because both
   * were invisible to a typecheck.
   */
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(
    cdp,
    `typeof window.__probeDoc === 'undefined' && [...document.querySelectorAll('button')].length > 10`,
    15000,
    'the app shell'
  );

  // Dispatched on the focused element, not on `document`. React listens at the
  // root and receives events that bubble *up*; a key dispatched at the document
  // never reaches an input's own handler, which is how a working Enter looks broken.
  const keydown = (init) =>
    cdp.eval(
      `(document.activeElement || document.body).dispatchEvent(
         new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, ${JSON.stringify(init)})))`
    );
  const openPalette = async () => {
    await keydown({ key: 'k', ctrlKey: true });
    await sleep(400);
    return cdp.eval(
      `Boolean(document.querySelector('input[aria-label="Search commands"]'))`
    );
  };
  const typeQuery = (text) =>
    cdp.eval(`(() => {
      const el = document.querySelector('input[aria-label="Search commands"]');
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

  const paletteOpen = await openPalette();
  step('Ctrl+K opens the command palette', paletteOpen, paletteOpen ? '' : 'no palette input');

  if (paletteOpen) {
    const before = await cdp.eval(
      `[...document.querySelectorAll('[data-active]')].length`
    );
    await typeQuery('kanban');
    await sleep(300);
    const filtered = await cdp.eval(
      `[...document.querySelectorAll('[data-active]')].length`
    );
    step('typing filters the command list', filtered > 0 && filtered < before, `${before} → ${filtered}`);

    await keydown({ key: 'Enter' });
    await sleep(700);
    const landed = await viewNow();
    step('Enter runs the first match', landed === 'kanban', `view=${landed}`);
  }

  // And it must not open over a form, where its actions would discard an edit.
  await keydown({ key: 'Escape' });
  await sleep(300);
  const paletteClosed = !(await cdp.eval(
    `Boolean(document.querySelector('input[aria-label="Search commands"]'))`
  ));
  step('Escape closes the palette', paletteClosed, paletteClosed ? '' : 'still open');

  const openedTaskForm = await clickText('New Item');
  await sleep(600);
  const formOpen = await cdp.eval(
    `Boolean([...document.querySelectorAll('button')].find((b) => /Create|Save/i.test(b.textContent || '')))`
  );
  if (openedTaskForm && formOpen) {
    const blockedPalette = await openPalette();
    step('Ctrl+K does not open on top of an open form', !blockedPalette, blockedPalette ? 'palette opened over the form' : '');
    await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(400);
  }


  /* ---------------------------------------------------------- focus timer */

  /**
   * The feature the whole app is built around, driven end to end: start the clock,
   * watch it move, finish, and check the seconds reached the day's record.
   *
   * A timer that renders but never banks its time would be the worst bug this app
   * could have, because the star is the reward and it would silently never arrive.
   * The buttons are found by their titles, which are stable, rather than by their
   * visible words, which are not.
   */
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(
    cdp,
    `typeof window.__probeDoc === 'undefined' && [...document.querySelectorAll('button')].length > 10`,
    15000,
    'the app shell'
  );

  const focusState = () =>
    cdp.eval(`(() => {
      const m = (document.body.innerText || '').match(/(\\d{1,2}:\\d{2}:\\d{2})/);
      const raw = localStorage.getItem('thetodo-focus-storage');
      const st = raw ? JSON.parse(raw).state || {} : {};
      const d = new Date();
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const bucket = (st.studyAnalytics || {})[key] || {};
      const total = Object.values(bucket).reduce((n, v) => n + (typeof v === 'number' ? v : 0), 0);
      return { clock: m ? m[1] : null, session: st.currentSessionSeconds ?? 0, todaySeconds: total, key };
    })()`);

  const pressTitle = (title) =>
    cdp.eval(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('title') === ${JSON.stringify(title)});
      if (!b) return false;
      b.click();
      return true;
    })()`);

  const openedFocus = await pressTitle('Focus Mode');
  step('Focus Mode opens', openedFocus, openedFocus ? '' : 'no Focus Mode button');
  // The screen mounts with animation; wait for its own button rather than a delay.
  await waitFor(
    cdp,
    "Boolean([...document.querySelectorAll('button')].find((b) => b.getAttribute('title') === 'Start recording this session'))",
    8000,
    'the focus screen'
  );

  // Wait for the screen itself (its exit button), not for Start — Start only
  // exists once a subject has been chosen, so waiting on it would wait forever.
  const focusReady = await waitFor(
    cdp,
    "Boolean([...document.querySelectorAll('button')].find((b) => b.getAttribute('title') === 'Exit Focus Mode'))",
    8000,
    'the focus screen'
  );
  // The screen refuses to start until a subject is chosen, and says so in the
  // button's title — so the flow chooses one, the way a student must.
  const pressText = (text) =>
    cdp.eval(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)});
      if (!b) return false;
      b.click();
      return true;
    })()`);
  const choseSubject = focusReady && (await pressText('AL Physics'));
  const started = choseSubject && (await pressTitle('Start recording this session'));
  step('the timer starts', Boolean(started), started ? '' : 'no Start button');

  if (started) {
    const first = await focusState();
    await sleep(2600);
    const second = await focusState();
    step(
      'the clock moves while it runs',
      Boolean(first.clock) && first.clock !== second.clock,
      `${first.clock} -> ${second.clock}`
    );

    const finished = await pressTitle("Stop the timer and save this session to today's total");
    await sleep(700);
    const after = await focusState();
    step(
      "the session lands in today's record",
      finished && after.todaySeconds > second.todaySeconds,
      `${second.todaySeconds}s -> ${after.todaySeconds}s`
    );
    step('finishing clears the clock', after.session === 0, `session=${after.session}s`);
  }
  console.log('\nUI probe — driven in a real browser engine\n');
  for (const r of report) {
    const status = r.ok ? 'PASS' : 'FAIL';
    console.log(`  ${status}  ${r.view}  (view=${r.view}, ${r.chars} chars)`);
    for (const m of r.missing) console.log(`          missing: ${m}`);
    for (const e of r.errors) console.log(`          threw:    ${e.slice(0, 300)}`);
    if (!r.ok && r.sample) console.log(`          on screen: "${r.sample}"`);
  }
  console.log('\n  Flows\n');
  for (const f of flow) {
    console.log(`  ${f.ok ? 'PASS' : 'FAIL'}  ${f.name}${f.detail ? ` (${f.detail})` : ''}`);
  }
  const failed = report.filter((r) => !r.ok).length;
  const flowFailed = flow.filter((f) => !f.ok).length;
  console.log(`\n  ${report.length - failed}/${report.length} views rendered`);
  console.log(`  ${flow.length - flowFailed}/${flow.length} exit steps worked\n`);

  edge.kill();
  // The profile is still locked for a moment after the browser exits, so this is
  // best-effort: a leftover temp folder is not worth failing a real result over.
  await sleep(500);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* the OS will clear %TEMP% anyway */
  }

  process.exit(failed ? 1 : 0);
})();
