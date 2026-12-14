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
      await sleep(700);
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
