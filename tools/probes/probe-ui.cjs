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
const { STUB } = require('../lib/tauri-stub.cjs');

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
        // A confirm nobody answers blocks the page, and every step after it fails
        // for the wrong reason.
        if (msg.method === 'Page.javascriptDialogOpening' && this.onDialog) this.onDialog(msg);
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
const { VIEWS: ALL_VIEWS, SEED_SCRIPT } = require('../lib/seed.cjs');

/** Detailed expectations for the screens this probe has been taught; the rest get
 *  the shared list's own "this text only appears here" marker. */
const DETAILED = {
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

const VIEWS = { ...ALL_VIEWS, ...DETAILED };
// Screens with no hand-written expectation still have to say something, and the
// marker that proves the screen arrived is the right thing to ask for.
for (const [name, view] of Object.entries(VIEWS)) {
  if (!view.expect) view.expect = [new RegExp(view.ready, 'i')];
}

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
  const requested = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const unknown = requested.filter((a) => !(a in VIEWS));
  if (unknown.length) {
    // Silently falling back to the default set meant a typo ran six screens and
    // passed, which reads exactly like the screen you asked for being fine.
    console.error(
      `Unknown view: ${unknown.join(', ')}. Known views: ${Object.keys(VIEWS).join(', ')}`
    );
    process.exit(2);
  }
  const names = requested.length ? requested : Object.keys(VIEWS);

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
  // The shared seed, not a private two-store copy: the copy drifted from the real
  // store shapes and left most screens empty, which is why only seven of them were
  // ever driven.
  await cdp.eval(SEED_SCRIPT + '\n"seeded"');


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

    // Click the sidebar entry, which is the only way the view changes. Focus Mode
    // is not a sidebar entry, so it is reached by its own title.
    const clicked = await cdp.eval(`
      (() => {
        const want = ${JSON.stringify(view.nav ?? '')};
        const focusMode = ${view.focus ? 'true' : 'false'};
        const nodes = [...document.querySelectorAll('button, a')];
        const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
        const hit = focusMode
          ? nodes.find((b) => (b.getAttribute('title') || '') === 'Focus Mode')
          : nodes.find((b) => label(b).toLowerCase() === want.toLowerCase())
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
      ? [`could not click "${view.nav ?? 'Focus Mode'}" — buttons on screen: ${clicked.labels.join(' | ')}`]
      : view.expect.filter((re) => !new RegExp(re.source, 'i').test(text)).map(String);
    if (clicked.ok && !arrived) {
      missing.push(
        `the ${view.nav ?? 'Focus Mode'} view never appeared after clicking. view trace: ${trace.join(' -> ')}. Clicked: ${clicked.matched}`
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
      ok: freshDoc && missing.length === 0 && errors.length === 0 && exceptions.length === 0,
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
  // A real dialog handler. `setJavaScriptDialogOpeningHandler` is a Puppeteer
  // convenience that does not exist in the protocol, so the call was rejected and
  // silently swallowed — leaving a `window.confirm` free to block the page and make
  // the escape that follows look broken.
  cdp.onDialog = () => {
    cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  };
  await cdp.send('Page.enable');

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
      // The chip toggles: pressing the one already chosen clears the selection and
      // the Start button becomes "Choose a subject first". Only choose if unchosen.
      if (b.getAttribute('aria-pressed') === 'true') return true;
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

    /**
     * Alt-tabbing must not end the session.
     *
     * The app used to listen for `visibilitychange` and commit — which fires on the
     * way *back* as well as the way out, so switching to a browser mid-hour banked
     * the session and stopped the timer: the circle emptied and the hour could never
     * fill for anyone who used a second window.
     */
    await pressTitle('Start recording this session');
    await sleep(1200);
    const beforeHide = await focusState();
    // Only the visibility change, which is what an alt-tab actually fires.
    await cdp.eval(`document.dispatchEvent(new Event('visibilitychange')); 'sent'`);
    await sleep(1400);
    const afterShow = await focusState();
    step(
      'alt-tabbing keeps the session running',
      afterShow.session > beforeHide.session,
      `${beforeHide.session}s -> ${afterShow.session}s`
    );

    // And closing the window does bank it, which is the half that must still work.
    const beforeClose = await focusState();
    await cdp.eval(`window.dispatchEvent(new Event('pagehide')); 'closing'`);
    await sleep(500);
    const afterClose = await focusState();
    step(
      'closing the window banks the session',
      afterClose.todaySeconds >= beforeClose.todaySeconds + beforeClose.session && afterClose.session === 0,
      `banked ${beforeClose.session}s`
    );
  }

  /* --------------------------------------------------- the drain, measured */

  /**
   * Finishing must empty the tube, and stop.
   *
   * This caught a real freeze: the animation loop read `displayedRef`, which was a
   * fresh object literal on every render rather than a ref, so it kept subtracting
   * from the value it had captured and the water stuck ~2 points below where it
   * started — while the loop scheduled frames forever. Reading the tube's own
   * transform is the only way to see that; the clock and the store both looked fine.
   */
  // Poll rather than sample once: opened after a navigation, the overlay takes a
  // variable moment to mount, and one sample made these two steps flaky —
  // "level=null%" is a race, not a frozen tube.
  // Parsed with split and parseFloat, not a regular expression: a regex has to survive
  // two layers of escaping (this file, then the template literal, then a string sent to
  // the page) and a half-escaped one throws inside the page, which reads as a broken
  // tube rather than a broken probe.
  const readLevel = () =>
    cdp.eval(`(() => {
      const el = [...document.querySelectorAll('div')].find((d) => (d.style.transform || '').indexOf('translateY') >= 0);
      if (!el) return null;
      const inside = String(el.style.transform).split('translateY(')[1];
      if (!inside) return null;
      const pct = parseFloat(inside);
      return Number.isFinite(pct) ? Math.round(100 - pct) : null;
    })()`);
  const waterLevel = async (tries = 24) => {
    for (let i = 0; i < tries; i++) {
      const level = await readLevel();
      if (level !== null) return level;
      await sleep(150);
    }
    return null;
  };

  // A session part-way through its hour: 3000 of 3600 seconds.
  await cdp.eval(`(() => {
    const raw = localStorage.getItem('thetodo-focus-storage');
    if (!raw) return false;
    const data = JSON.parse(raw);
    data.state.currentSessionSeconds = 3000;
    data.state.isRunning = false;
    data.state.sessionStartedAt = null;
    localStorage.setItem('thetodo-focus-storage', JSON.stringify(data));
    return true;
  })()`);
  await cdp.send('Page.navigate', { url: URL });
  await sleep(1600);
  await pressTitle('Focus Mode');
  await sleep(900);

  const filled = await waterLevel();
  step('the tube shows the session so far', filled !== null && filled >= 70, `level=${filled}%`);

  // Count frames, so a stuck tube can be told from a loop that never ran.
  await cdp.eval(`(() => {
    window.__frames = 0;
    const orig = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => { window.__frames++; return orig(cb); };
    return true;
  })()`);

  await pressTitle("Stop the timer and save this session to today's total");
  await sleep(1800);
  const drained = await waterLevel();
  const frames = await cdp.eval('window.__frames');
  const dbg = await cdp.eval('({ticks: window.__drainTicks, cur: window.__drainCur, target: window.__drainTarget, vis: document.visibilityState})');
  console.log('    drain debug', JSON.stringify(dbg));
  step('finishing empties it', drained === 0, `level=${drained}%, frames=${frames}`);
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

  // Both halves decide the exit code. It used to be the views alone, so the whole
  // SilentBoy / palette / timer round trip could print FAIL while the process
  // exited 0 — and `npm run check:all` chained on that exit code.
  process.exit(failed || flowFailed ? 1 : 0);
})();
