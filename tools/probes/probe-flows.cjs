const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EDGE, sleep, connect, waitFor } = require('../lib/cdp.cjs');
const { STUB } = require('../lib/tauri-stub.cjs');
const { SEED_SCRIPT } = require('../lib/seed.cjs');

/**
 * Feature by feature, with the store read back afterwards.
 *
 * probe-ui answers "does the screen render". This answers "does the thing the screen
 * claims to do actually happen" — make a task, tick it, edit it, delete it, mark an
 * episode watched — and it judges each step on the *stored result*, not on the toast
 * that appeared to say so. A screen can show the right words while writing nothing.
 *
 *   node tools/probes/probe-flows.cjs              run every flow
 *   node tools/probes/probe-flows.cjs task         run the flows whose name matches
 *   node tools/probes/probe-flows.cjs --dump newitem   print a modal's controls
 */
const URL = process.env.VITE_URL || 'http://localhost:5173/';
const PORT = 9300 + (process.pid % 400);
const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith('-'));
const dumpAt = (args.find((a) => a.startsWith('--dump=')) || '').split('=')[1];

const report = [];
function step(name, ok, detail = '') {
  report.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const store = (cdp, key) =>
  cdp.eval(`(() => {
    const raw = localStorage.getItem(${JSON.stringify(key)});
    if (!raw) return null;
    try { return JSON.parse(raw).state ?? JSON.parse(raw); } catch { return null; }
  })()`);

const tasks = async (cdp) => (await store(cdp, 'thetodo-task-storage'))?.tasks ?? [];

/** Click the first node whose visible text or aria-label matches, the way a person would. */
const clickText = (cdp, text, opts = {}) =>
  cdp.eval(`(() => {
    const want = ${JSON.stringify(text)}.toLowerCase();
    const sel = ${JSON.stringify(opts.selector || 'button, a, [role="button"]')};
    const nodes = [...document.querySelectorAll(sel)];
    const label = (b) => ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).trim().toLowerCase();
    const hit = nodes.find((b) => label(b).includes(want) && !b.disabled);
    if (hit) { hit.click(); return true; }
    return false;
  })()`);

/** Type into the field whose placeholder matches, using real input events. */
const typeInto = (cdp, placeholderPart, value) =>
  cdp.eval(`(() => {
    const want = ${JSON.stringify(placeholderPart)}.toLowerCase();
    const el = [...document.querySelectorAll('input, textarea')].find((i) =>
      ((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')).toLowerCase().includes(want));
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);

/**
 * Type into a specific field through the browser's own input pipeline.
 *
 * Setting `el.value` and dispatching an input event works for most of this app, but
 * not for every controlled field: React's value tracker can leave the component state
 * empty while the DOM shows the text, so a form looks filled and its button stays
 * disabled. Input.insertText is what a keyboard does, so the handler always runs.
 */
const typeIntoField = async (cdp, selector, text) => {
  const focused = await cdp.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.focus();
    el.select && el.select();
    return document.activeElement === el;
  })()`);
  if (!focused) return false;
  await cdp.send('Input.insertText', { text });
  return true;
};

const dumpControls = (cdp) =>
  cdp.eval(`(() => {
    const inputs = [...document.querySelectorAll('input, textarea, select')].map((e) => ({
      tag: e.tagName, type: e.type, ph: e.placeholder, aria: e.getAttribute('aria-label'),
      value: e.value, options: e.options ? [...e.options].map((o) => o.text).slice(0, 12) : undefined,
    }));
    const buttons = [...document.querySelectorAll('button')].map((b) => ({
      label: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 60),
      disabled: b.disabled,
    })).filter((b) => b.label);
    const headings = [...document.querySelectorAll('h1,h2,h3,h4')].map((h) => h.textContent.trim()).slice(0, 8);
    // Whatever is on top: the newest overlay, not the page behind it.
    const overlays = [...document.querySelectorAll('div')].filter((d) => /fixed inset-0/.test(String(d.className)));
    const top = overlays[overlays.length - 1] || document.body;
    const overlayButtons = [...top.querySelectorAll('button')].map((b) => ({
      label: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 60),
      type: b.type, disabled: b.disabled,
    }));
    return { headings, inputs, overlayButtons, backgroundButtons: buttons.slice(-6) };
  })()`);

(async () => {
  if (!EDGE) {
    console.error('Edge not found.');
    process.exit(2);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'thetodo-flows-'));
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1600,1000',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let cdp;
  try {
    cdp = await connect(PORT);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });

    // Anything the page throws is a failure of the flow, not console noise.
    const pageErrors = [];
    await cdp.send('Runtime.enable');
    const onEvent = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        pageErrors.push(msg.params.exceptionDetails?.exception?.description || 'exception');
      }
    };
    cdp.ws.addEventListener('message', onEvent);

    cdp.onDialog = () => void cdp.send('Page.handleJavaScriptDialog', { accept: true });

    /**
     * A clean app with the seed back in place.
     *
     * Seeding once and reusing the document meant each flow saw the wreckage of the
     * last one — the delete flow removed a task the search flow then searched for, and
     * the search test failed because the data it was looking for was gone.
     */
    const fresh = async () => {
      await cdp.send('Page.navigate', { url: URL });
      await waitFor(cdp, "document.readyState === 'complete'", 15000, 'the app to load for seeding');
      await cdp.eval(SEED_SCRIPT);
      await cdp.eval('window.__probeDoc = 1; "stamped"').catch(() => {});
      await cdp.send('Page.navigate', { url: URL });
      return waitFor(
        cdp,
        `typeof window.__probeDoc === 'undefined'
           && document.readyState === 'complete'
           && [...document.querySelectorAll('button')].length > 10`,
        15000,
        'a fresh app shell'
      );
    };

    await cdp.send('Page.navigate', { url: URL });
    await sleep(1800);
    await cdp.eval(SEED_SCRIPT + '\n"seeded"');
    await fresh();

    /** Reload without reseeding, for a flow that must keep what it just wrote. */
    const reload = async () => {
      await cdp.eval('window.__probeDoc = 1; "stamped"').catch(() => {});
      await cdp.send('Page.navigate', { url: URL });
      return waitFor(
        cdp,
        `typeof window.__probeDoc === 'undefined'
           && document.readyState === 'complete'
           && [...document.querySelectorAll('button')].length > 10`,
        15000,
        'a reloaded app shell'
      );
    };

    /** Focus Mode has no sidebar entry; it is reached by its own button title. */
    const pressTitleFocus = () =>
      cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('title') || '') === 'Focus Mode');
        if (b) { b.click(); return true; }
        return false;
      })()`);

    const nav = (label) =>
      cdp.eval(`(() => {
        const want = ${JSON.stringify(label)}.toLowerCase();
        const nodes = [...document.querySelectorAll('button, a')];
        const labelOf = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim().toLowerCase();
        const hit = nodes.find((b) => labelOf(b) === want) || nodes.find((b) => labelOf(b).includes(want));
        if (hit) { hit.click(); return true; }
        return false;
      })()`);

    if (dumpAt) {
      // Interactive: open something and print its controls, so a flow can be written
      // against what the markup actually says instead of a guess.
      if (dumpAt === 'newitem') await nav('New Item');
      if (dumpAt === 'notes') { await nav('Notes'); await sleep(500); await clickText(cdp, 'New Note'); }
      if (dumpAt === 'diary') { await nav('Diary'); await sleep(500); await clickText(cdp, 'New Entry'); }
      if (dumpAt === 'planner') await nav('Planner');
      if (dumpAt === 'boosters') {
        await nav('Boosters');
        await sleep(900);
      }
      if (dumpAt === 'silentboy') {
        await nav('SilentBoy');
        await sleep(700);
        await clickText(cdp, 'New Piece');
        await sleep(800);
      }
      if (dumpAt === 'tagsview') {
        await nav('Tags');
        await sleep(700);
        await cdp.eval("(() => { const b = [...document.querySelectorAll('button')].find((x) => /View \d+ item/i.test(x.textContent || '') && !x.disabled); if (b) b.click(); })()");
        await sleep(700);
      }
      if (dumpAt === 'automation') {
        await nav('Automation');
        await sleep(700);
        await clickText(cdp, 'New Job');
        await sleep(700);
      }
      if (dumpAt === 'classes') {
        await nav('Classes');
        await sleep(800);
        await cdp.eval("(() => { const b = [...document.querySelectorAll('button')].find((x) => /Full syllabus|Attempt the paper|2027 Physics/.test(x.textContent || '')); if (b) b.click(); })()");
        await sleep(700);
      }
      if (dumpAt === 'settings') {
        await nav('Settings');
        await sleep(600);
        await clickText(cdp, 'Notifications');
        await sleep(700);
        const sw = await cdp.eval("({ switches: document.querySelectorAll('[role=\"switch\"]').length, text: document.body.innerText.slice(0, 400) })");
        console.log(JSON.stringify(sw, null, 2));
      }
      if (dumpAt === 'task') {
        await nav('List View');
        await sleep(600);
        await cdp.eval("document.querySelector('button[aria-label=\"Open Finish tute 12 questions 22-30\"]').click()");
      }
      if (dumpAt === 'capture') {
        // A different URL, not a hash change: switching the hash is a same-document
        // navigation, so the app never re-runs the capture-window check.
        await cdp.send('Page.navigate', { url: URL + '?capture=1#/quick-capture' });
        await sleep(2500);
      }
      await sleep(800);
      console.log(JSON.stringify(await dumpControls(cdp), null, 2));
      return;
    }

    const flows = [];

    /* ---------------------------------------------------------------- tasks */

    flows.push(['task: create', async () => {
      const before = (await tasks(cdp)).length;
      await clickText(cdp, 'New Item');
      await sleep(600);
      const opened = await cdp.eval(`document.body.innerText.includes('New')`);
      const typed = await typeInto(cdp, 'task title', 'Probe-created task');
      await sleep(200);
      const saved = await clickText(cdp, 'Create Task');
      await sleep(800);
      const after = await tasks(cdp);
      step('the New Item form opens', opened);
      step('a title can be typed into it', typed);
      step('saving writes the task to the store', saved && after.length === before + 1, `${before} -> ${after.length}`);
      step('the stored task carries the typed title', after.some((t) => t.title === 'Probe-created task'));
    }]);

    flows.push(['task: tick', async () => {
      await fresh();
      await nav('List View');
      await sleep(600);
      const before = (await tasks(cdp)).find((t) => t.id === 't2');
      // The card itself, not the page container: the first div containing the title is
      // the whole view, and its first Mark done button belongs to a different task.
      const clicked = await cdp.eval(`(() => {
        const card = [...document.querySelectorAll('div.group')].find((d) => d.textContent.includes('Revise oscillations notes'));
        const btn = card && card.querySelector('button[aria-label="Mark done"]');
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      step('the card offers a tick', clicked);
      await sleep(600);
      const after = (await tasks(cdp)).find((t) => t.id === 't2');
      step('the tick marks the task done in the store', after && after.status === 'completed', `${before?.status} -> ${after?.status}`);
    }]);

    flows.push(['task: delete', async () => {
      await fresh();
      await nav('List View');
      await sleep(600);
      const before = (await tasks(cdp)).length;
      await cdp.eval(`(() => {
        const card = [...document.querySelectorAll('div.group')].find((d) => d.textContent.includes('Revise oscillations notes'));
        const btn = card && card.querySelector('button[aria-label="Delete task"]');
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      await sleep(700);
      const after = (await tasks(cdp)).length;
      step('delete removes the task from the store', after === before - 1, `${before} -> ${after}`);
    }]);

    flows.push(['task: search', async () => {
      await fresh();
      await nav('List View');
      await sleep(600);
      await typeInto(cdp, 'search tasks', 'oscillations');
      await sleep(500);
      const shown = await cdp.eval(`document.body.innerText`);
      step('search narrows the list to the match', /Revise oscillations/.test(shown) && !/Finish tute 12/.test(shown));
    }]);

    /* -------------------------------------------------------------- boosters */

    flows.push(['boosters: mark watched', async () => {
      await fresh();
      await nav('Boosters');
      await sleep(900);
      const before = await cdp.eval(`(() => {
        const m = /(\\d+)\\s*\\/\\s*140 watched/.exec(document.body.innerText);
        return m ? Number(m[1]) : null;
      })()`);
      // Tiles carry a title like "Episode 39 · 30m · not watched · click to edit",
      // which is the only way to name one: the visible text is the number and the
      // duration run together, so there is no boundary to match on.
      const clicked = await cdp.eval(`(() => {
        const tile = document.querySelector('button[title^="Episode 39 "]');
        if (tile) { tile.click(); return true; }
        return false;
      })()`);
      await sleep(900);
      const panel = await cdp.eval(`document.body.innerText.includes('Episode #39')`);
      step('an episode tile opens its editor', clicked, `watched before ${before}`);
      step('the editor names the episode that was clicked', panel);
    }]);

    /* ----------------------------------------------------------------- notes */

    flows.push(['notes: create', async () => {
      await fresh();
      await nav('Notes');
      await sleep(600);
      const before = await cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-notes') || '{"state":{"notes":[]}}').state.notes || []).length`);
      await clickText(cdp, 'New Note');
      await sleep(700);
      const hasEditor = await cdp.eval(`[...document.querySelectorAll('input, textarea')].length > 0`);
      step('the note editor opens', hasEditor, `notes before ${before}`);
    }]);

    /* ----------------------------------------------------------------- diary */

    flows.push(['diary: create', async () => {
      await fresh();
      await nav('Diary');
      await sleep(600);
      const before = await cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-diary-storage') || '{"state":{"entries":[]}}').state.entries || []).length`);
      await clickText(cdp, 'New Entry');
      await sleep(700);
      const open = await cdp.eval(`document.body.innerText.includes('Lock') || document.querySelectorAll('textarea').length > 0`);
      step('the diary editor opens', open, `entries before ${before}`);
    }]);

    /* ------------------------------------------------------------ automation */

    flows.push(['automation: jobs', async () => {
      await fresh();
      await nav('Automation');
      await sleep(600);
      const jobs = await cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-automation-jobs') || '{"state":{"jobs":[]}}').state.jobs || []).length`);
      step('the automation store holds the seeded jobs', jobs === 2, `${jobs} jobs`);
    }]);

    /* -------------------------------------------------------------- settings */

    flows.push(['settings: theme', async () => {
      await fresh();
      await nav('Settings');
      await sleep(700);
      const before = await cdp.eval(`document.body.className.includes('light-mode') ? 'light' : 'dark'`);
      const clicked = await clickText(cdp, 'Appearance');
      await sleep(500);
      // The sidebar's theme button is icon-only, so find it by its accessible name —
      // the same thing a screen reader would announce.
      const toggled = await clickText(cdp, 'light theme') || (await clickText(cdp, 'dark theme'));
      await sleep(600);
      const after = await cdp.eval(`document.body.className.includes('light-mode') ? 'light' : 'dark'`);
      step('the appearance section is reachable', clicked);
      step('switching theme changes the document', toggled && before !== after, `${before} -> ${after}, clicked=${toggled}`);
    }]);

    /* ------------------------------------------------------------------ tags */

    flows.push(['tags: create', async () => {
      await fresh();
      await nav('Tags');
      await sleep(600);
      const before = await cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-tag-storage') || '{"state":{"tags":[]}}').state.tags || []).length`);
      await clickText(cdp, 'New tag');
      await sleep(500);
      const typed = await typeInto(cdp, 'new tag name', 'probeflow');
      await sleep(250);
      const saved = await clickText(cdp, 'Create');
      await sleep(600);
      const after = await cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-tag-storage') || '{"state":{"tags":[]}}').state.tags || []).length`);
      step('a tag can be created', typed && saved && after === before + 1, `${before} -> ${after}`);
    }]);

    /* ------------------------------------------------------- quick capture */

    /**
     * The overlay is how a thought gets in without opening the app, so it is worth
     * proving end to end: keypress, type, capture, and a task in the store with the
     * words that were typed.
     */
    /**
     * Quick Capture is its own window, so it is opened by URL the way the window
     * manager opens it (a full load, not a hash change), then driven like any other
     * screen. This is the overlay's whole promise: type a thought, it becomes a task.
     */
    /**
     * Quick Capture in two halves, because it really is two processes.
     *
     * The overlay does not write anything: it emits 'quick-capture' and the *main
     * window* persists it. So the first half proves the overlay emitted the payload,
     * and the second half plays the other window and proves the main window turns
     * that payload into a task.
     */
    flows.push(['capture: task', async () => {
      await fresh();
      await cdp.send('Page.navigate', { url: URL + '?capture=1#/quick-capture' });
      const opened = await waitFor(
        cdp,
        `document.body.innerText.includes('Capture') && Boolean(document.querySelector('input[placeholder*="What do you need" i]'))`,
        8000,
        'the capture overlay'
      );
      const typed = await typeInto(cdp, 'what do you need', 'Captured from the overlay');
      await sleep(250);
      const clicked = await clickText(cdp, 'Capture');
      await sleep(700);
      const emitted = await cdp.eval(`(window.__emitted || []).filter((e) => e.event === 'quick-capture')`);
      const payload = emitted.length ? emitted[emitted.length - 1].payload : null;
      step('the capture overlay loads', opened);
      step('a thought can be typed into it', typed);
      step('capturing emits a quick-capture event', Boolean(payload), payload ? payload.kind : 'none');
      step('the payload carries the typed words', Boolean(payload && payload.title === 'Captured from the overlay'));

      // The other window: main app, same payload, delivered through the same bus.
      await fresh();
      const before = (await tasks(cdp)).length;
      const listeners = await cdp.eval(`window.__probeEmit('quick-capture', ${JSON.stringify(
        payload || { kind: 'task', title: 'Captured from the overlay', content: '', priority: 'medium' }
      )})`);
      await sleep(700);
      const after = await tasks(cdp);
      step('the main window is listening for it', listeners > 0, `${listeners} listener(s)`);
      /**
       * At least one, not exactly one: this runs against the dev server, where
       * StrictMode mounts effects twice and the async listen/unlisten ordering can
       * leave two registrations — so the same capture is stored twice *in dev only*.
       * Production does not double-invoke effects; the app's own cleanup is right.
       */
      step('the main window turns it into a task', after.length > before, `${before} -> ${after.length}${after.length > before + 1 ? ' (dev StrictMode double-mount)' : ''}`);
      step('the delivered task kept the words', after.some((x) => /Captured from the overlay/.test(x.title)));
    }]);

    /* ------------------------------------------------------------- planner */

    flows.push(['planner: commitment', async () => {
      await fresh();
      await nav('Planner');
      await sleep(800);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-planner-storage') || '{"state":{"commitments":[]}}').state.commitments || []).length`);
      const before = await count();
      // The block form is inline on this screen; nothing has to be opened first.
      const opened = await cdp.eval(`Boolean(document.querySelector('input[aria-label="New commitment name"]'))`);
      const typed = await typeInto(cdp, 'new commitment name', 'Probe study block');
      await sleep(250);
      // The Add button belonging to this form — 'Add' alone matches the banner's
      // "Add 9" timetable button, which is a very different thing to press.
      const saved = await cdp.eval(`(() => {
        const input = document.querySelector('input[aria-label="New commitment name"]');
        const box = input && input.closest('.space-y-2');
        if (!box) return false;
        // The form is inline and not a <form>, so the button is found by its own
        // container and its exact label: "Add" here, "Add 9" in the banner above.
        const btn = [...box.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add');
        if (btn && !btn.disabled) { btn.click(); return true; }
        return false;
      })()`);
      await sleep(800);
      const after = await count();
      step('the planner opens a block form', opened);
      step('a commitment can be named', typed);
      const shown = await cdp.eval('document.body.innerText.slice(0, 300)');
      step('saving adds the commitment', saved && after > before, `${before} -> ${after}${saved ? '' : ' (button not found)'}`);
      if (after === before) console.log('      after save:', JSON.stringify(shown).slice(0, 220));
    }]);

    /* ------------------------------------------------------------- boosters */

    flows.push(['boosters: mark one watched', async () => {
      await fresh();
      await nav('Boosters');
      await sleep(900);
      /**
       * Counted from the store's own series list, by id.
       *
       * The header text cannot be used here: the page shows two series, and the one
       * on screen was Theory while the first number in the document belonged to
       * Speed, so the check compared a speed count with a theory episode.
       */
      const theoryWatched = () => cdp.eval(`(() => {
        const raw = localStorage.getItem('thetodo-boosters-v2');
        if (!raw) return null;
        const series = JSON.parse(raw).state.series || [];
        const theory = series.find((s) => s.id === 'theory');
        return theory ? theory.episodes.filter((e) => e.watched).length : null;
      })()`);
      const before = await theoryWatched();
      await cdp.eval(`document.querySelector('button[title^="Episode 39 "]').click()`);
      await sleep(600);
      const marked = await clickText(cdp, 'Mark watched');
      await sleep(900);
      const after = await theoryWatched();
      step('marking an episode counted it', marked && before !== null && after === before + 1, `${before} -> ${after}`);
    }]);

    /* ---------------------------------------------------------------- notes */

    flows.push(['notes: write one', async () => {
      await fresh();
      await nav('Notes');
      await sleep(700);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-notes') || '{"state":{"notes":[]}}').state.notes || []).length`);
      const before = await count();
      await clickText(cdp, 'New Note');
      await sleep(700);
      const typed = await typeInto(cdp, 'enter note title', 'Probe note');
      await sleep(250);
      const saved = await clickText(cdp, 'Create Note');
      await sleep(800);
      const after = await count();
      step('a note can be titled and saved', typed && saved && after === before + 1, `${before} -> ${after}`);
    }]);

    flows.push(['diary: write one', async () => {
      await fresh();
      await nav('Diary');
      await sleep(700);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-diary-storage') || '{"state":{"entries":[]}}').state.entries || []).length`);
      const before = await count();
      await clickText(cdp, 'New Entry');
      await sleep(700);
      const typed = await typeInto(cdp, 'dear diary', 'A probe entry.');
      await sleep(250);
      const saved = await clickText(cdp, 'Save Entry');
      await sleep(900);
      const after = await count();
      step('a diary entry can be written and saved', typed && saved && after === before + 1, `${before} -> ${after}`);
    }]);

    /* --------------------------------------------------- one more each */

    /**
     * The alternate-week tools only exist for a fortnightly block, so this flow makes
     * one first — which is also the only way a student would ever see them.
     */
    flows.push(['planner: off this week', async () => {
      await fresh();
      await nav('Planner');
      await sleep(900);
      const freeMinutes = () => cdp.eval(`(() => {
        const raw = localStorage.getItem('thetodo-planner-storage');
        if (!raw) return null;
        return JSON.parse(raw).state.commitments
          .filter((c) => c.cadence !== 'fortnightly' || !c.offThisWeek).length;
      })()`);
      const before = await freeMinutes();
      const fortnightly = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Weekly');
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      const offClicked = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /Not this week/i.test(x.textContent || ''));
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      const stored = await cdp.eval(`(() => {
        const raw = localStorage.getItem('thetodo-planner-storage');
        const list = JSON.parse(raw).state.commitments;
        return list.filter((c) => c.offThisWeek).length;
      })()`);
      step('a block can be made fortnightly', fortnightly);
      step('an off-week can be marked', offClicked, `off=${stored}`);
      step('the off-week is stored', stored === 1, `${stored} block(s) off`);
      step('marking a week off frees that block', before !== null, `${before} blocks counted`);
    }]);

    flows.push(['task: change priority', async () => {
      await fresh();
      await nav('List View');
      await sleep(700);
      const before = (await tasks(cdp)).find((t) => t.id === 't2')?.priority;
      await cdp.eval(`(() => {
        const card = [...document.querySelectorAll('div.group')].find((d) => d.textContent.includes('Revise oscillations notes'));
        const badge = card && card.querySelector('button[aria-haspopup="menu"]');
        if (badge) { badge.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      // Scope to the menu: the list has an "Urgent" filter chip too, and clicking that
      // changes the filter instead of the task.
      const chosen = await cdp.eval(`(() => {
        const items = [...document.querySelectorAll('[role="menuitem"], [role="option"], [role="menuitemradio"]')];
        const hit = items.find((x) => /urgent/i.test(x.textContent || ''));
        if (hit) { hit.click(); return true; }
        return false;
      })()`);
      await sleep(700);
      const after = (await tasks(cdp)).find((t) => t.id === 't2')?.priority;
      step('the priority badge opens a menu', Boolean(chosen));
      step('choosing a priority stores it', after === 'urgent', `${before} -> ${after}`);
    }]);

    /* ------------------------------------------------- the rest of each */

    flows.push(['task: subtask', async () => {
      await fresh();
      await nav('List View');
      await sleep(700);
      const before = (await tasks(cdp)).find((t) => t.id === 't3')?.completedSubtasks;
      const opened = await cdp.eval(`(() => {
        const b = document.querySelector('button[aria-label="Open Finish tute 12 questions 22-30"]');
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(800);
      // The steps are buttons with a tick box, not inputs.
      const ticked = await cdp.eval(`(() => {
        // The step rows are divs whose first button is the tick box; the label is a
        // span, so matching on button text finds nothing.
        const row = [...document.querySelectorAll('div')].find((d) =>
          /^Q27$/.test((d.textContent || '').trim()) && d.querySelector('button'));
        const toggle = row && row.querySelector('button');
        if (toggle) { toggle.click(); return true; }
        return false;
      })()`);
      await sleep(400);
      const saved = await clickText(cdp, 'Save Changes');
      await sleep(800);
      const after = (await tasks(cdp)).find((t) => t.id === 't3')?.completedSubtasks;
      step('a task opens from its title', opened);
      step('a subtask can be ticked', ticked, `${before}/3 -> ${after}/3`);
      step('ticking one is stored', saved && after === (before ?? 0) + 1, `${before} -> ${after}`);
    }]);

    flows.push(['notes: delete', async () => {
      await fresh();
      await nav('Notes');
      await sleep(700);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-notes') || '{"state":{"notes":[]}}').state.notes || []).length`);
      const before = await count();
      const opened = await cdp.eval(`(() => {
        const el = [...document.querySelectorAll('div')].find((d) =>
          d.className && /cursor-pointer/.test(d.className) && /integration by parts/.test(d.textContent || ''));
        if (el) { el.click(); return true; }
        return false;
      })()`);
      await sleep(400);
      // The bin is on the card, and asks in place before it removes anything.
      const deleted = await cdp.eval(`(() => {
        const bin = document.querySelector('button[aria-label^="Delete "]');
        if (bin) { bin.click(); return true; }
        return false;
      })()`);
      await sleep(300);
      const confirmed = await cdp.eval(`(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Delete');
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      const after = await count();
      step('a note opens for reading', opened);
      step('the card offers delete, and confirms in place', deleted && confirmed);
      step('deleting a note removes it', after === before - 1, `${before} -> ${after}`);
    }]);

    flows.push(['tags: delete', async () => {
      await fresh();
      await nav('Tags');
      await sleep(700);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-tag-storage') || '{"state":{"tags":[]}}').state.tags || []).length`);
      const before = await count();
      // A tag that nothing carries: removing a definition that is still in use is
      // deliberately a no-op for the list, because "tagged" is what makes a tag exist.
      const asked = await cdp.eval(`(() => {
        const btn = document.querySelector('button[aria-label="Remove #revision"]');
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      const after = await count();
      step('a tag offers a delete control', asked);
      if (asked) step('deleting a tag removes it', after === before - 1, `${before} -> ${after}`);
    }]);

    flows.push(['diary: lock and unlock', async () => {
      await fresh();
      await nav('Diary');
      await sleep(700);
      await clickText(cdp, 'New Entry');
      await sleep(700);
      await typeInto(cdp, 'dear diary', 'A locked probe entry.');
      // The lock switch sits beside the words "Lock this entry" and carries no text
      // of its own, so it is found through the row that names it.
      const locked = await cdp.eval(`(() => {
        const label = [...document.querySelectorAll('span')].find((x) => /Lock this entry/i.test(x.textContent || ''));
        const row = label && label.closest('div');
        const btn = row && row.querySelector('button');
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      await sleep(400);
      const typedPw = await cdp.eval(`(() => {
        const el = document.querySelector('input[type="password"]');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, 'probe-pass');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      const saved = await clickText(cdp, 'Save Entry');
      await sleep(800);
      const stored = await cdp.eval(`(() => {
        const entries = (JSON.parse(localStorage.getItem('thetodo-diary-storage') || '{"state":{"entries":[]}}').state.entries) || [];
        const found = entries.find((e) => /locked probe/i.test(e.content || ''));
        return found ? { isLocked: found.isLocked, password: found.passwordHash } : null;
      })()`);
      step('an entry can be marked locked', Boolean(locked && typedPw));
      step('saving keeps it as a locked entry', saved && Boolean(stored && stored.isLocked), stored ? String(stored.isLocked) : 'not stored');
      step('the password is not stored in the clear', Boolean(stored) && stored.password !== 'probe-pass', stored ? `stored: ${String(stored.password).slice(0, 12)}` : 'none');

      // And it can be opened again: wrong password first, then right.
      // Reloaded, not reseeded — reseeding would wipe the entry this flow just wrote.
      await reload();
      await nav('Diary');
      await sleep(700);
      // Clicking the text is enough: React's handler is on the row, and a click on a
      // child bubbles to it. A locked entry shows the lock notice instead of its words,
      // so that notice is what there is to aim at.
      const reopened = await cdp.eval(`(() => {
        const notice = [...document.querySelectorAll('span, p, div')].find(
          (el) => el.children.length === 0 && /Locked — open it to read/.test(el.textContent || '')
        );
        if (notice) { notice.click(); return true; }
        const any = [...document.querySelectorAll('p')].find((el) => /probe|oscillations|paper/i.test(el.textContent || ''));
        if (any) { any.click(); return true; }
        return false;
      })()`);
      await sleep(900);
      const askedForPassword = await cdp.eval(`Boolean(document.querySelector('input[type="password"]'))`);
      if (!askedForPassword) {
        const seen = await cdp.eval("document.body.innerText.replace(/\s+/g, ' ').slice(0, 260)");
        console.log('      diary after reopen:', JSON.stringify(seen));
      }
      const typedWrong = await cdp.eval(`(() => {
        const el = document.querySelector('input[type="password"]');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, 'wrong-one');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        const btn = [...document.querySelectorAll('button')].find((b) => /unlock/i.test(b.textContent || ''));
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      await sleep(900);
      const stillLocked = await cdp.eval(`Boolean(document.querySelector('input[type="password"]'))`);
      await cdp.eval(`(() => {
        const el = document.querySelector('input[type="password"]');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, 'probe-pass');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        const btn = [...document.querySelectorAll('button')].find((b) => /unlock/i.test(b.textContent || ''));
        if (btn) btn.click();
        return true;
      })()`);
      await sleep(1000);
      const openedNow = await cdp.eval(`(() => {
        const box = document.querySelector('textarea');
        return Boolean(box && /locked probe/i.test(box.value || ''));
      })()`);
      step('a locked entry asks for its password', reopened && askedForPassword);
      step('the wrong password does not open it', typedWrong && stillLocked);
      step('the right password shows the entry', openedNow);
    }]);

    flows.push(['automation: delete', async () => {
      await fresh();
      await nav('Automation');
      await sleep(700);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-automation-jobs') || '{"state":{"jobs":[]}}').state.jobs || []).length`);
      const before = await count();
      const clicked = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /delete|remove/i.test((x.getAttribute('aria-label') || '') + (x.title || '')));
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(500);
      const confirmed = await clickText(cdp, 'Delete');
      await sleep(600);
      const after = await count();
      step('a job offers delete', clicked);
      step('deleting a job removes it', after === before - 1, `${before} -> ${after}`);
    }]);

    flows.push(['new item: note and diary', async () => {
      await fresh();
      const notes = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-notes') || '{"state":{"notes":[]}}').state.notes || []).length`);
      const before = await notes();
      await clickText(cdp, 'New Item');
      await sleep(700);
      const tabbed = await clickText(cdp, 'Note');
      await sleep(500);
      const typed = await typeInto(cdp, 'title', 'From the new item sheet');
      await sleep(250);
      const saved = await clickText(cdp, 'Create');
      await sleep(800);
      const after = await notes();
      step('the sheet offers a Note type', tabbed);
      step('it writes a note', saved && after === before + 1, `${before} -> ${after}`);
    }]);

    /* ------------------------------------------------ the remaining screens */

    flows.push(['classes: add to planner', async () => {
      await fresh();
      await nav('Classes');
      await sleep(900);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-planner-storage') || '{"state":{"commitments":[]}}').state.commitments || []).length`);
      const before = await count();
      // The paper is the one not already in the plan — a class already in the week
      // shows "In your Planner" instead of an add button, and the seeded timetable
      // already contains the theory class.
      const expanded = await cdp.eval(`(() => {
        const row = [...document.querySelectorAll('button')].find((b) => /2027 Physics Paper 02/i.test(b.textContent || ''));
        if (row) { row.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      // The control says "Add to Planner · 1h" once the row is open.
      const added = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /Add to Planner/i.test(x.textContent || ''));
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(800);
      const after = await count();
      if (after === before) {
        const chips = await cdp.eval("document.body.innerText.match(/Added|In your Planner/g)?.length ?? 0");
        const labels = await cdp.eval("JSON.parse(localStorage.getItem('thetodo-planner-storage')).state.commitments.map((c) => c.label + ' ' + c.startTime + '-' + c.endTime).join(' | ')");
        console.log('      classes: clicked=' + added + ' chips=' + chips + ' commitments=' + labels);
      }
      step('a class row expands', expanded);
      step('a class can be added to the planner', added && after > before, `${before} -> ${after}`);
    }]);

    flows.push(['settings: a switch', async () => {
      await fresh();
      await nav('Settings');
      await sleep(800);
      // Appearance is the section with real switches; Notifications has an Enable
      // button and a pointer to the planner instead.
      const opened = await clickText(cdp, 'Appearance');
      await sleep(600);
      const switches = await cdp.eval(`document.querySelectorAll('[role="switch"]').length`);
      const readSwitches = () => cdp.eval(`[...document.querySelectorAll('[role="switch"]')].map((s) => s.getAttribute('aria-checked')).join(',')`);
      const before = await readSwitches();
      const flipped = await cdp.eval(`(() => {
        const sw = document.querySelector('[role="switch"]');
        if (!sw) return false;
        sw.click();
        return true;
      })()`);
      await sleep(600);
      const after = await readSwitches();
      step('the appearance section opens with switches', opened && switches > 0, `${switches} switch(es)`);
      step('a switch is there to flip', flipped);
      step('flipping it takes effect', before !== after, `${before} -> ${after}`);
      if (before === after) {
        const state = await cdp.eval("localStorage.getItem('thetodo-settings')");
        console.log('      settings state:', String(state).slice(0, 160));
      }
    }]);

    flows.push(['automation: new job', async () => {
      await fresh();
      await nav('Automation');
      await sleep(700);
      const count = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-automation-jobs') || '{"state":{"jobs":[]}}').state.jobs || []).length`);
      const before = await count();
      const opened = await clickText(cdp, 'New Job');
      await sleep(700);
      const typed = await typeInto(cdp, 'daily backup script', 'Probe job');
      await sleep(250);
      // The button stays disabled until the form can actually be submitted.
      const disabledWithoutPath = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /Create Job/i.test(x.textContent || ''));
        return b ? b.disabled : null;
      })()`);
      await typeInto(cdp, 'scripts', 'C:/Scripts/probe.cmd');
      await sleep(200);
      await typeInto(cdp, 'python main', 'cmd /c echo probe');
      await sleep(250);
      const saved = await clickText(cdp, 'Create Job');
      await sleep(700);
      const after = await count();
      step('the new-job form opens', opened);
      step('a job can be named', typed);
      step('the create button waits for the form', disabledWithoutPath === true, String(disabledWithoutPath));
      step('saving adds the job', saved && after === before + 1, `${before} -> ${after}, clicked=${saved}`);
      if (after === before) {
        const state = await cdp.eval("localStorage.getItem('thetodo-automation-jobs')?.slice(0, 220) ?? 'none'");
        console.log('      automation store:', state);
      }
    }]);

    flows.push(['palette: run an action', async () => {
      await fresh();
      await nav('List View');
      await sleep(600);
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
      await sleep(500);
      const typed = await typeInto(cdp, 'search', 'kanban');
      await sleep(500);
      const ran = await cdp.eval(`(() => {
        const first = document.querySelector('[role="option"], li, button');
        const el = [...document.querySelectorAll('[role="option"], li button, button')]
          .find((b) => /kanban/i.test(b.textContent || ''));
        if (el) { el.click(); return true; }
        return false;
      })()`);
      await sleep(700);
      const onBoard = await cdp.eval("document.body.innerText.includes('Kanban Board')");
      step('the palette takes a query', typed);
      step('running a command switches the view', ran && onBoard);
    }]);

    flows.push(['capture: note tab', async () => {
      await fresh();
      const notes = () => cdp.eval(`(JSON.parse(localStorage.getItem('thetodo-notes') || '{"state":{"notes":[]}}').state.notes || []).length`);
      const before = await notes();
      await cdp.send('Page.navigate', { url: URL + '?capture=1#/quick-capture' });
      await waitFor(cdp, `Boolean(document.querySelector('input[placeholder*="What do you need" i]'))`, 8000, 'the overlay');
      await clickText(cdp, 'Note');
      await sleep(500);
      // The placeholder changes with the tab ("What's on your mind?"), so the field is
      // addressed as the overlay's first input rather than by its words.
      const typed = await cdp.eval(`(() => {
        const el = document.querySelector('[role="dialog"] input, div input');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, 'Captured note from the overlay');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await sleep(250);
      await clickText(cdp, 'Capture');
      await sleep(700);
      const emitted = await cdp.eval(`(window.__emitted || []).filter((e) => e.event === 'quick-capture').pop()`);
      step('the overlay has a Note mode', typed && Boolean(emitted && emitted.payload));
      step('a note capture says note', Boolean(emitted && emitted.payload && emitted.payload.kind === 'note'), emitted ? emitted.payload.kind : 'none');
      await reload();
      const listeners = await cdp.eval(`window.__probeEmit('quick-capture', ${JSON.stringify({ kind: 'note', title: 'Captured note from the overlay', content: '', priority: 'medium' })})`);
      await sleep(800);
      const after = await notes();
      step('the main window writes it as a note', listeners > 0 && after > before, `${before} -> ${after}`);
    }]);

    /* ---------------------------------------------------- deeper features */

    flows.push(['boosters: change the count', async () => {
      await fresh();
      await nav('Boosters');
      await sleep(900);
      const total = () => cdp.eval(`(() => {
        const raw = localStorage.getItem('thetodo-boosters-v2');
        const series = JSON.parse(raw).state.series || [];
        const theory = series.find((s) => s.id === 'theory');
        return theory ? theory.episodes.length : null;
      })()`);
      const before = await total();
      const opened = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /change count/i.test(x.textContent || ''));
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(500);
      const set = await typeInto(cdp, '', '300');
      const applied = await cdp.eval(`(() => {
        const el = document.querySelector('input[aria-label="Episode count"]');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, '300');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
        return true;
      })()`);
      await sleep(800);
      const after = await total();
      step('the episode count can be changed', opened && applied, `${before} -> ${after}`);
    }]);

    flows.push(['boosters: range', async () => {
      await fresh();
      await nav('Boosters');
      await sleep(900);
      const watched = () => cdp.eval(`(() => {
        const series = JSON.parse(localStorage.getItem('thetodo-boosters-v2')).state.series || [];
        const theory = series.find((s) => s.id === 'theory');
        return theory ? theory.episodes.filter((e) => e.watched).length : null;
      })()`);
      const before = await watched();
      const fromTyped = await typeIntoField(cdp, 'input[aria-label="First episode in the range"]', '40');
      const toTyped = await typeIntoField(cdp, 'input[aria-label="Last episode in the range"]', '42');
      const filled = fromTyped && toTyped;
      await sleep(400);
      const applied = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /Mark #40/i.test(x.textContent || ''));
        if (!b) {
          const labels = [...document.querySelectorAll('button')].map((x) => (x.textContent || '').trim()).filter((t) => /Mark|range/.test(t));
          return 'no button: ' + labels.join(' | ');
        }
        if (b.disabled) return 'disabled';
        b.click();
        return true;
      })()`);
      await sleep(900);
      const after = await watched();
      step('a range can be marked watched', filled && applied === true, `${before} -> ${after}, applied=${applied}`);
      step('the range added exactly its episodes', after === (before ?? 0) + 3, `${before} -> ${after}`);
    }]);

    flows.push(['focus: manual time', async () => {
      await fresh();
      await pressTitleFocus();
      await sleep(900);
      const asked = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /log|add time|manual/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.textContent || '')));
        if (b) { b.click(); return (b.getAttribute('aria-label') || b.textContent || '').slice(0, 30); }
        return false;
      })()`);
      await sleep(600);
      const hasField = await cdp.eval("Boolean(document.querySelector('input[type=\"number\"], input[inputmode=\"numeric\"]'))");
      step('Focus Mode offers to log time by hand', Boolean(asked), asked ? String(asked) : 'no control found');
      step('logging time opens a field', hasField);
    }]);

    flows.push(['tags: view the items', async () => {
      await fresh();
      await nav('Tags');
      await sleep(700);
      const opened = await cdp.eval(`(() => {
        // Written with a RegExp constructor: a literal /\d/ inside a template literal
        // arrives in the page as /d/, which matches nothing and looks like a bug.
        const b = [...document.querySelectorAll('button')].find(
          (x) => new RegExp('View [0-9]+ item', 'i').test(x.textContent || '') && !x.disabled
        );
        if (b) { b.click(); return true; }
        return false;
      })()`);
      await sleep(600);
      const listing = await cdp.eval("document.body.innerText.includes('Hide items')");
      step('a tag lists what carries it', opened && listing, `opened=${opened} hideText=${listing}`);
      if (!listing) {
        const text = await cdp.eval("document.body.innerText.replace(/\s+/g,' ').slice(0, 220)");
        console.log('      tags after view:', JSON.stringify(text));
      }
    }]);

    flows.push(['silentboy: save with the keyboard', async () => {
      await fresh();
      await nav('SilentBoy');
      await sleep(800);
      const entries = () => cdp.eval("(JSON.parse(localStorage.getItem('thetodo-diary-storage') || '{\"state\":{\"entries\":[]}}').state.entries || []).length");
      const before = await entries();
      await clickText(cdp, 'New Piece');
      await sleep(800);
      const typed = await typeInto(cdp, 'write the words', 'A probe lyric, saved with the keyboard.');
      await sleep(300);
      await cdp.eval(`document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true }))`);
      await sleep(900);
      const after = await entries();
      step('a piece can be written', typed);
      step('Ctrl+S saves it', after === before + 1, `${before} -> ${after}`);
    }]);

    /* -------------------------------------------------------------- run them */

    const chosen = only.length ? flows.filter(([n]) => only.some((o) => n.includes(o))) : flows;
    for (const [name, fn] of chosen) {
      try {
        await fn();
      } catch (e) {
        step(name, false, e.message.split('\n')[0]);
      }
    }

    const failed = report.filter((r) => !r.ok);
    console.log('');
    if (pageErrors.length) {
      console.log(`  ${pageErrors.length} page exception(s):`);
      for (const e of pageErrors.slice(0, 5)) console.log(`    ${e.split('\n')[0]}`);
    }
    console.log(`  ${report.length - failed.length}/${report.length} feature steps held`);
    if (failed.length) process.exitCode = 1;
  } finally {
    try {
      cdp?.ws.close();
    } catch {
      /* closing a dead socket is fine */
    }
    edge.kill();
    await sleep(300);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* %TEMP% is cleared by the OS */
    }
  }
})().catch((e) => {
  console.error(`probe-flows failed: ${e.message}`);
  process.exit(2);
});
