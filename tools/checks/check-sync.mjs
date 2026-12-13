import fs from 'node:fs';
import path from 'node:path';

/**
 * Consistency check across the two halves of the system.
 *
 * TheToDo reads schedule.json from the engine, and the two are separate programs
 * with separate type definitions. Nothing in either language links them, so the
 * only thing that catches a drift is this check: every field the Classes screen
 * reads has to exist in the engine's export, or that column silently renders
 * empty. It also guards the two performance and data-safety invariants that are
 * easy to break by accident.
 */

const ROOT = process.cwd();
// The engine is part of this repository, not a separate project, so the two
// halves are checked against each other from the same tree.
const ENGINE_ROOT = process.env.ENGINE_ROOT ?? path.join(ROOT, 'engine');

const reports = [];
const add = (name, ok, detail) => reports.push({ name, ok, detail });

const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);

/* ---------------------------------------------- 1. the file they share */

const classes = read(path.join(ROOT, 'src', 'lib', 'classRadar.ts'));
add('classRadar.ts exists', classes !== null, 'cannot read src/lib/classRadar.ts');

if (classes) {
  // [field name, comment describing where it lives]
  const SHARED = [
    ['RadarEvent', 'events'],
    ['date', 'date'],
    ['startTime', 'startTime'],
    ['endTime', 'endTime'],
    ['classType', 'classType'],
    ['isFullSyllabus', 'isFullSyllabus'],
    ['questions', 'questions'],
    ['questionCount', 'questionCount'],
    ['episode', 'episode'],
    ['kind', 'kind'],
    ['tute', 'tute'],
    ['headline', 'headline'],
    ['original', 'original'],
    ['postedAt', 'postedAt'],
    ['counts', 'counts'],
    ['boosterPlan', 'boosterPlan'],
    ['range', 'range'],
    ['timezone', 'timezone'],
  ];

  for (const [uiField] of SHARED) {
    add(`UI declares: ${uiField}`, classes.includes(uiField), `missing from src/lib/classRadar.ts`);
  }

  // The superseded range shape must be gone: a leftover would mean the type
  // still promises a range the engine no longer sends.
  for (const gone of ['questionStart', 'questionEnd', 'questionRange']) {
    add(
      `superseded field removed: ${gone}`,
      !new RegExp(`\\b${gone}\\b`).test(classes),
      `${gone} is still declared but the engine no longer sends it`
    );
  }
}

/* --------------------------------------- 2. the engine actually agrees */

const engineExport = read(path.join(ENGINE_ROOT, 'server', 'src', 'pipeline', 'export.ts'));
if (engineExport) {
  for (const f of [
    'date',
    'startTime',
    'endTime',
    'classType',
    'isFullSyllabus',
    'questions',
    'questionCount',
    'episode',
    'kind',
    'tute',
    'headline',
    'original',
    'postedAt',
    'counts',
    'boosterPlan',
    'range',
    'timezone',
  ]) {
    add(`engine emits: ${f}`, new RegExp(`\\b${f}\\b`).test(engineExport), `not found in export.ts`);
  }
} else {
  add('engine source reachable', false, `no engine at ${ENGINE_ROOT}`);
}

/* ---------------------------- 3. no whole-store subscriptions at the root */

const app = read(path.join(ROOT, 'src', 'App.tsx'));
if (app) {
  // Comments are stripped first: the explanation of why this matters names the
  // very calls it is complaining about, and matching those would flag the fix.
  const code = app.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const whole = code.match(/use\w+Store\(\)/g) ?? [];
  add(
    'no whole-store subscriptions in App',
    whole.length === 0,
    `found ${whole.join(', ')} — re-renders the whole tree on any change`
  );
}

/* --------------------------------- 4. the persisted stores are all backed up */

const backup = read(path.join(ROOT, 'src', 'lib', 'backup.ts'));
const storeDir = path.join(ROOT, 'src', 'stores');
if (backup && fs.existsSync(storeDir)) {
  const persisted = new Set();
  for (const file of fs.readdirSync(storeDir)) {
    const text = read(path.join(storeDir, file)) ?? '';
    for (const m of text.matchAll(/name:\s*'(thetodo-[\w-]+)'/g)) persisted.add(m[1]);
  }
  for (const key of [...persisted].sort()) {
    add(`backup covers ${key}`, backup.includes(key), 'a store is persisted but not backed up');
  }
}

/* ----------------------------------------------- 5. engine-side storage */

const engineSchema = read(path.join(ENGINE_ROOT, 'server', 'src', 'db', 'schema.ts'));
if (engineSchema) {
  for (const col of ['tute_name', 'question_numbers', 'booster_episode', 'crosscheck']) {
    add(`engine column: ${col}`, engineSchema.includes(col), 'not in the engine schema');
  }
  add(
    'engine dropped the superseded range columns',
    !/question_range|question_start|question_end/.test(engineSchema),
    'the old range shape is still present, but the export has no fallback for it'
  );
}

const envExample = read(path.join(ROOT, '.env.example'));
if (envExample) {
  add('env documents TG_API_ID', /TG_API_ID\s*=/.test(envExample), 'not documented');
  add('env documents TG_API_HASH', /TG_API_HASH\s*=/.test(envExample), 'not documented');
}

/* ------------------------------------------------------- 6. the 460 tiles */

const grid = read(path.join(ROOT, 'src', 'components', 'boosters', 'BoosterGrid.tsx'));
if (grid) {
  add('booster tile is memoised', /memo\(function Chip/.test(grid), 'the grid lost its memo');
  /**
   * The grid must stay bounded, but `content-visibility` is no longer how.
   *
   * It was used to skip off-screen tiles, and it did that — while reserving a
   * fixed one-tile height for a row that could wrap to two, which drew every row
   * on top of the one below at a narrow window. The rows are chunked instead: a
   * bounded number of tiles per row, one grid per chunk, so the work per scroll is
   * still proportional to the rows in view rather than to all 460 tiles.
   *
   * The invariant is therefore the chunking, not the CSS property. A check that
   * pins a particular technique stops the code from getting better and says
   * nothing about the property it was protecting.
   */
  /**
   * The grid must lay every tile out in one rhythm.
   *
   * An earlier version checked for `content-visibility`, which was the technique of
   * the day and also the bug: it reserved one tile's height for a row that could
   * wrap, so the rows were drawn on top of each other. Then it checked for row
   * chunking, which produced a second bug — 24 tiles per chunk rarely fill a whole
   * number of lines, so every chunk ended in a ragged partial row. What actually
   * matters is that the tiles are laid out by one grid and that each one is still
   * memoised, which the checks above pin.
   */
  add(
    'booster tiles are laid out by a single grid',
    /gridTemplateColumns/.test(grid) && !/contentVisibility/.test(grid) && !/PER_ROW/.test(grid),
    'the booster grid went back to per-row layout tricks or a chunked grid'
  );
  add(
    'booster tile props unchanged',
    /num,\s*minutes,\s*watched/.test(grid),
    'a prop was added to the tile, which widens every memo comparison'
  );
}

/* ------------------------------------- 7. how the two halves find each other */

/**
 * The engine bundle.
 *
 * The engine builds two files: `server.cjs`, which only *exports* the app so tests
 * can require it without binding a port, and `server-launcher.cjs`, which is what
 * actually calls `startServer()`. The desktop shell has to launch the second one.
 *
 * It used to launch the first, which exited immediately having bound nothing —
 * and the button reported that it had started the engine, because spawning a
 * process and starting a server are not the same thing. Nothing else in the
 * project would have caught it, so it is checked here.
 */
const rustMain = read(path.join(ROOT, 'src-tauri', 'src', 'main.rs'));
const engineBuild = read(path.join(ROOT, 'engine', 'build.mjs'));
if (rustMain && engineBuild) {
  const entry = rustMain.match(/const ENGINE_ENTRY: &str = "([^"]+)"/)?.[1] ?? null;
  add('the app names the engine entry point', entry !== null, 'ENGINE_ENTRY is not declared');
  if (entry) {
    add(
      'the app launches the engine launcher, not the library',
      entry === 'server-launcher.cjs',
      `launches ${entry}, which exports the app and exits without listening`
    );
    add(
      'the build produces the file the app launches',
      new RegExp(`["'\`]?${entry}["'\`?]`).test(engineBuild),
      `engine/build.mjs does not emit ${entry}`
    );
  }
  add(
    'no sidecar is referenced as the launch path',
    !/sidecar\("classradar-engine"\)/.test(rustMain),
    'the sidecar is not bundled, so this can only fail'
  );
}

/**
 * One data folder, in the project.
 *
 * The engine used to fall back to `<engine>/data` when the app did not tell it
 * where to look, which created a second database and a second Telegram session:
 * one live, one dead, and nothing on screen to say which. Both halves now resolve
 * a `data` folder inside the project by walking up to the same root test, and this
 * compares the two so they cannot drift.
 */
const enginePaths = read(path.join(ENGINE_ROOT, 'server', 'src', 'paths.ts'));
if (enginePaths && rustMain) {
  add(
    'the data folder is a `data` folder inside the project',
    rustMain.includes('const DATA_SUBDIR: &str = "data"'),
    'the Rust side does not declare the project data folder'
  );
  add(
    'the engine also resolves a `data` folder inside the project',
    enginePaths.includes('path.join(projectRoot(), "data")'),
    'engine/paths.ts does not fall back to <project>/data'
  );
  add(
    'both halves find the project root the same way',
    /package\.json/.test(rustMain) &&
      /package\.json/.test(enginePaths) &&
      /engine/.test(rustMain) &&
      /engine/.test(enginePaths),
    'the two root-finding tests differ, so they can resolve different folders'
  );
  add(
    'the engine no longer defaults to a folder inside its own source tree',
    !/path\.join\(APP_ROOT,\s*["']data["']\)/.test(enginePaths),
    'a data folder inside the engine source is exactly what created the duplicate'
  );
  add(
    'the data folder is not in the user profile',
    !/APPDATA/.test(enginePaths) || enginePaths.includes('CLASSRADAR_DATA_DIR'),
    'the engine still resolves a profile folder by default'
  );
}

/**
 * One credentials file.
 *
 * Settings wrote the credentials somewhere the engine never read, so saving them
 * appeared to do nothing. Both sides must name the same file in the data folder.
 */
if (enginePaths && rustMain) {
  add(
    'both halves agree on the credentials filename',
    enginePaths.includes('telegram-credentials.json') &&
      rustMain.includes('telegram-credentials.json'),
    'the app and the engine are looking at different files'
  );
}

/**
 * One schedule load.
 *
 * The file used to be read separately in App, in Classes and in Settings, each
 * with its own copy of the study-plan pointer sync — which is how the booster
 * banner and the classes list could disagree. Now there is one hook.
 */
const useSchedule = read(path.join(ROOT, 'src', 'lib', 'useSchedule.ts'));
if (useSchedule) {
  const app = read(path.join(ROOT, 'src', 'App.tsx')) ?? '';
  const classes = read(path.join(ROOT, 'src', 'components', 'classes', 'ClassesView.tsx')) ?? '';
  add(
    'the schedule is loaded by one hook, owned by App',
    app.includes('useScheduleFeed(') && !classes.includes('useScheduleFeed('),
    'a screen is loading schedule.json itself, so it can disagree with the others'
  );
}

/**
 * The daily goal is derived, not typed in.
 *
 * There was a second "Daily goal" box beside the derived one, and the two answered
 * the same question differently — which is how the progress bar read permanently
 * full.
 */
const planner = read(path.join(ROOT, 'src', 'components', 'planner', 'PlannerView.tsx'));
const plannerStore = read(path.join(ROOT, 'src', 'stores', 'plannerStore.ts'));
if (planner && plannerStore) {
  add(
    'the study goal comes from free time x intensity',
    plannerStore.includes('export function studyBudget') && planner.includes('studyBudget(free, studyRatio)'),
    'the derived goal is no longer the source of truth'
  );
  add(
    'the manual daily-goal box is gone',
    !/aria-label="Daily study goal in minutes"/.test(planner),
    'a second, disagreeing goal input is back on the planner'
  );
}

/**
 * Every command the webview calls must exist in the Rust shell.
 *
 * `invoke()` is untyped, so renaming or removing a `#[tauri::command]` is
 * invisible to `tsc`: the call compiles, and at runtime it throws "command not
 * found" in whatever screen happens to use it. That happened to the command that
 * resolves the schedule path, and it is the reason a real screen could not find
 * the data at all. Checked here so a rename cannot pass typecheck again.
 */
if (rustMain) {
  const registered = new Set(
    [...rustMain.matchAll(/\bfn\s+([a-z_][a-z0-9_]*)\s*\(/g)].map((m) => m[1])
  );
  const invoked = new Set();
  const srcDir = path.join(ROOT, 'src');
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) {
        for (const m of read(full).matchAll(/invoke<[^>]*>\('([a-z_][a-z0-9_]*)'/g)) {
          invoked.add(m[1]);
        }
      }
    }
  };
  if (fs.existsSync(srcDir)) walk(srcDir);

  for (const cmd of [...invoked].sort()) {
    add(
      `rust command exists: ${cmd}`,
      registered.has(cmd),
      'the webview calls it but the command is not in src-tauri/src/main.rs'
    );
  }
}

/**
 * Every nav entry must point at a view that exists.
 *
 * "List View" was wired to `dashboard`, so the task list could not be reached from
 * the sidebar at all — the student clicked it and got the overview, where class
 * work and their own long-term tasks sat mixed together with no way to separate
 * them. Nothing caught it: the type is a plain string, the component existed, the
 * build was clean and all 67 tests passed. The UI probe found it by clicking.
 */
const sidebar = read(path.join(ROOT, 'src', 'components', 'common', 'Sidebar.tsx'));
const appSource = read(path.join(ROOT, 'src', 'App.tsx'));
if (sidebar && appSource) {
  const navEntries = [
    ...[...sidebar.matchAll(/\{\s*icon:\s*\w+,\s*label:\s*'([^']+)',\s*view:\s*'([^']+)'/g)],
    ...[...sidebar.matchAll(/\{\s*view:\s*'([^']+)',\s*label:\s*'([^']+)'\s*\}/g)].map((m) => ({
      1: m[2],
      2: m[1],
    })),
  ].map((m) => ({ label: m[1], view: m[2] }));

  const rendered = new Set(
    [...appSource.matchAll(/case\s+'([a-z]+)':/g)].map((m) => m[1])
  );

  add(
    'the sidebar has nav entries to check',
    navEntries.length > 0,
    'no nav entries were parsed from Sidebar.tsx'
  );
  for (const { label, view } of navEntries) {
    add(
      `nav "${label}" points at a view that exists`,
      rendered.has(view),
      `navigates to '${view}', which App does not render`
    );
  }
  const unreachable = [...rendered].filter(
    (v) => !navEntries.some((n) => n.view === v) && v !== 'settings'
  );
  add(
    'every view App renders is reachable from the sidebar',
    unreachable.length === 0,
    `no nav entry points at: ${unreachable.join(', ')}`
  );
}

/**
 * The sidebar's icon-only buttons need accessible names.
 *
 * The settings button was a bare gear with no title and no label, so a screen
 * reader announced it as an unlabelled button — and the UI probe could not even
 * find it to click. These four are matched on their handler, which is specific to
 * this file's markup; a generic "button with no text" regex cannot tell an icon
 * button from one whose text is on a later line, and a check that cries wolf is
 * worse than none.
 */
if (sidebar) {
  for (const marker of [
    'onClick={toggleTheme}',
    "onClick={() => setView('settings')}",
    'onClick={toggleFocusMode}',
    "onClick={() => invoke('toggle_quick_capture')",
  ]) {
    const at = sidebar.indexOf(marker);
    add(
      `sidebar control "${marker.slice(0, 34)}…" exists`,
      at !== -1,
      'the sidebar no longer has this control'
    );
    if (at === -1) continue;

    // The attribute block runs from the handler to `className`. Scanning to the
    // first ">" does not work, because an arrow function contains one: the `=>` in
    // `onClick={() => ...}` is not the end of the tag.
    const rest = sidebar.slice(at, at + 500);
    const end = rest.indexOf('className=');
    const attrs = end === -1 ? rest : rest.slice(0, end);
    add(
      `sidebar control "${marker.slice(0, 34)}…" has an accessible name`,
      /aria-label=/.test(attrs) || /title=/.test(attrs),
      'an icon-only button with neither aria-label nor title'
    );
  }
}

/**
 * The quick-capture overlay must not activate itself.
 *
 * It is `alwaysOnTop`, so on Windows activating it pulls the taskbar into view over
 * whatever is fullscreen — which looks like a fault in the app rather than
 * something the overlay did. It showed because `show_qc_mini` called `set_focus()`
 * every time it appeared.
 */
const rustMainFull = rustMain;
if (rustMainFull) {
  const showMini = rustMainFull.slice(
    rustMainFull.indexOf('fn show_qc_mini'),
    rustMainFull.indexOf('fn hide_qc')
  );
  add(
    'showing the overlay does not take focus',
    showMini !== '' && !/set_focus\(\)/.test(showMini),
    'show_qc_mini still calls set_focus, which opens the taskbar over fullscreen'
  );
  add(
    'the mini overlay shape is unfocusable',
    /set_focusable\(false\)/.test(showMini),
    'a floating button should not activate its own window'
  );
  // The expanded menu has a text field, so focus belongs there — and only there.
  const expand = rustMainFull.slice(
    rustMainFull.indexOf('fn expand_quick_capture'),
    rustMainFull.indexOf('fn collapse_quick_capture')
  );
  add(
    'the expanded overlay takes focus for its text field',
    /set_focusable\(true\)/.test(expand) && /set_focus\(\)/.test(expand),
    'the menu has a text field, so it has to be focusable'
  );
}

/**
 * Every floating panel has to stay attached to the thing that opened it.
 *
 * A `position: fixed` panel is measured against the viewport, so coordinates taken
 * when it opened stop being true the moment the page scrolls. That is the
 * "the menu slides away from its button while I scroll" bug, and it was in
 * InteractivePriorityBadge.
 */
const anchored = read(path.join(ROOT, 'src', 'lib', 'useAnchoredPosition.ts'));
const priorityBadge = read(path.join(ROOT, 'src', 'components', 'tasks', 'InteractivePriorityBadge.tsx'));
if (anchored && priorityBadge) {
  add(
    'a floating panel must use the shared anchor hook',
    priorityBadge.includes('useAnchoredPosition'),
    'a fixed panel is positioned against the viewport and cannot follow its trigger'
  );
  // The specific mistake: measuring the trigger once, on open, and never again.
  add(
    'the panel does not measure its own position on open',
    !/getBoundingClientRect/.test(priorityBadge),
    'measuring once on open means the panel stays put while its trigger scrolls away'
  );
  add(
    'the anchor hook re-measures on scroll',
    /addEventListener\('scroll'/.test(anchored) && /capture: true/.test(anchored),
    'without a scroll listener the panel detaches from its trigger'
  );
  add(
    'the anchor hook keeps the panel inside the viewport',
    /MARGIN/.test(anchored) && /fitsAbove/.test(anchored),
    'a panel that opens downward off the bottom of the screen is unreachable'
  );
}

/* ------------------------------------------------------------- report */

const failed = reports.filter((r) => !r.ok);
console.log(`\nconsistency check — ${reports.length - failed.length}/${reports.length} passed\n`);
for (const r of failed) console.log(`  FAIL  ${r.name}\n        ${r.detail}`);
if (!failed.length) console.log('  everything lines up');
process.exit(failed.length ? 1 : 0);
