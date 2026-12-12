/**
 * Screenshot every screen, so a visual claim can be checked instead of guessed.
 *
 * tools/probe-ui.cjs already answers "did the view render and is the text all
 * there". That cannot see a clipped button, a colour that fails contrast, or two
 * panels overlapping — all of which typecheck and all of which pass a text check.
 *
 * This reuses the same Tauri stub (it is required: every `invoke` throws outside
 * Tauri, so the views would not mount at all in a plain browser) and captures a
 * full-page PNG per view into tools/shots/.
 *
 * Usage:  node tools/shots.cjs [view ...] [--width=1600] [--height=1000] [--theme=light]
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const probeSource = fs.readFileSync(path.join(__dirname, 'probe-ui.cjs'), 'utf8');

/** The stub is defined inside probe-ui.cjs; lift it out rather than duplicate it. */
const STUB_MATCH = probeSource.match(/const STUB = `([\s\S]*?)`;\n/);
if (!STUB_MATCH) {
  console.error('Could not find the Tauri stub in tools/probe-ui.cjs');
  process.exit(2);
}
// eslint-disable-next-line no-eval
const STUB = eval('`' + STUB_MATCH[1] + '`');

/**
 * The same timetable and task list tools/probe-ui.cjs seeds.
 *
 * Duplicated on purpose: lifting it out of the probe by regex broke the moment
 * the probe's seed changed shape, and a screenshot harness that silently seeds
 * nothing shows empty screens and looks like a product bug.
 */
const SEED = {
  'thetodo-planner-storage': {
    state: {
      commitments: [
        { id: 'a', label: 'Sleep', startTime: '02:00', endTime: '08:00', days: [0, 1, 2, 3, 4, 5, 6] },
        { id: 'b', label: 'Physics Theory Class', startTime: '15:00', endTime: '19:00', days: [4], subject: 'AL Physics' },
        { id: 'c', label: 'Applied Paper Class', startTime: '20:30', endTime: '22:30', days: [4], subject: 'Combined Maths' },
      ],
      reminders: [],
      enabledSubjects: ['Combined Maths', 'AL Physics', 'AL Chemistry', 'General English'],
      weakSubjects: ['AL Physics'], studyRatio: 0.8, onboarded: true,
    },
    version: 0,
  },
  'thetodo-task-storage': {
    state: {
      tasks: [
        { id: 't1', title: 'Attempt Paper 02', status: 'todo', priority: 'high',
          category: 'AL Physics', tags: ['class', 'paper'], origin: 'class',
          relatedClass: '2027 Physics Paper 02', autoSource: 'physics|paper|paper 02|full',
          dueDate: '2026-10-03', completedSubtasks: 0, totalSubtasks: 0,
          createdAt: '', updatedAt: '', description: 'Attempt all questions.' },
        { id: 't2', title: 'Revise oscillations notes', status: 'todo', priority: 'medium',
          category: 'AL Physics', tags: ['own'], origin: 'manual',
          completedSubtasks: 0, totalSubtasks: 0, createdAt: '', updatedAt: '' },
        { id: 't3', title: 'Finish tute 12 questions 22-30', status: 'in_progress', priority: 'urgent',
          category: 'Combined Maths', tags: ['tute'], origin: 'manual',
          completedSubtasks: 0, totalSubtasks: 0, createdAt: '', updatedAt: '' },
      ],
      scope: 'all', groupByDue: true,
    },
    version: 0,
  },
  'thetodo-note-storage': {
    state: {
      notes: [
        { id: 'n1', title: 'Oscillations formula sheet', content: '<p>SHM: T = 2π√(m/k)</p>',
          folder: 'Physics', tags: ['formula'], isPinned: true, createdAt: '', updatedAt: '' },
        { id: 'n2', title: 'Tute 12 questions I keep missing', content: '<p>Q27, Q30</p>',
          folder: 'Physics', tags: ['tute'], isPinned: false, createdAt: '', updatedAt: '' },
      ],
      selectedNoteId: null,
    },
    version: 0,
  },
};

/** Turn the seed object into a page-side script. */
const seedScript = Object.entries(SEED)
  .map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`)
  .join('\n');

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : dflt;
};
const URL = process.env.VITE_URL || 'http://localhost:5173/';
const WIDTH = Number(flag('width', 1600));
const HEIGHT = Number(flag('height', 1000));
const THEME = flag('theme', 'dark');
const OUT = path.join(root, 'tools', 'shots');
fs.mkdirSync(OUT, { recursive: true });

const PORT = 9222 + ((process.pid + 91) % 400);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWS = {
  dashboard: { nav: 'Dashboard', ready: 'Dashboard' },
  list: { nav: 'List View', ready: 'From classes' },
  kanban: { nav: 'Kanban', ready: 'Kanban' },
  matrix: { nav: 'Matrix', ready: 'Matrix' },
  planner: { nav: 'Planner', ready: 'Subject balance' },
  classes: { nav: 'Classes', ready: 'Reading engine' },
  boosters: { nav: 'Boosters', ready: 'Boosters' },
  notes: { nav: 'Notes', ready: 'Notes' },
  diary: { nav: 'Diary', ready: 'Diary' },
  tags: { nav: 'Tags', ready: 'New tag' },
  silentboy: { nav: 'SilentBoy', ready: 'SilentBoy' },
  automation: { nav: 'Automation', ready: 'Automation' },
  settings: { nav: 'Settings', ready: 'Tuition channels' },
  focus: { focus: true, ready: 'Study Time' },
};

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
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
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
      }, 60000);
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
  throw new Error('could not reach a page target');
}

async function waitFor(cdp, expression, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.eval(`Boolean(${expression})`)) return true;
    } catch {
      /* mid-navigation */
    }
    await sleep(200);
  }
  return false;
}

(async () => {
  if (!EDGE) {
    console.error('Edge not found');
    process.exit(2);
  }
  const wanted = args.filter((a) => a in VIEWS);
  const names = wanted.length ? wanted : Object.keys(VIEWS);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'thetodo-shots-'));
  spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    `--window-size=${WIDTH},${HEIGHT}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const cdp = await connect(PORT);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
  });

  await cdp.send('Page.navigate', { url: URL });
  await sleep(1800);
  await cdp.eval(seedScript + '\n"seeded"');

  for (const name of names) {
    const view = VIEWS[name];
    await cdp.eval('window.__shotsDoc = 1; "x"').catch(() => {});
    await cdp.send('Page.navigate', { url: URL });
    await waitFor(
      cdp,
      `typeof window.__shotsDoc === 'undefined'
         && document.readyState === 'complete'
         && [...document.querySelectorAll('button')].length > 10`,
      15000
    );
    await sleep(900);

    if (view.focus) {
      // Focus Mode is reached from the focus overlay's own entry point.
      await cdp.eval(`
        (() => {
          const b = [...document.querySelectorAll('button')].find((x) =>
            /focus/i.test((x.getAttribute('title') || '') + ' ' + (x.textContent || '')));
          if (b) b.click();
          return Boolean(b);
        })()
      `);
    } else {
      await cdp.eval(`
        (() => {
          const want = ${JSON.stringify(view.nav)};
          const nodes = [...document.querySelectorAll('button, a')];
          const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
          const hit = nodes.find((b) => label(b).toLowerCase() === want.toLowerCase())
            || nodes.find((b) => label(b).toLowerCase().includes(want.toLowerCase()));
          if (hit) hit.click();
          return Boolean(hit);
        })()
      `);
    }

    await waitFor(cdp, `new RegExp(${JSON.stringify(view.ready)}, 'i').test(document.body.innerText)`, 8000);
    await sleep(700);

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(OUT, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));

    const errors = cdp.events
      .filter((e) => e.method === 'Runtime.exceptionThrown')
      .map((e) => e.params.exceptionDetails.exception?.description?.split('\n')[0] || 'exception');
    console.log(`  ${path.relative(root, file)}  ${WIDTH}x${HEIGHT}  ${errors.length ? 'ERRORS: ' + errors.join(' | ') : ''}`);
    cdp.events.length = 0;
  }

  await cdp.send('Page.captureScreenshot', {}).catch(() => {});
  process.exit(0);
})();
