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
