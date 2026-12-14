# AGENTS.md — read this first

You are working on **TheToDo**, a local-first study planner for a Sri Lankan A/L
student, plus the Telegram reading engine that feeds it. This file is the map, the
rules, and the list of things already known and fixed. Keep it current: if you
learn something that would have saved you time, add it here.

---

## 1. Where things are

```
D:/PROJECTS/TheToDo/                 <- the working folder the owner gave me
  TheToDo/                           <- THIS is the repository (git root)
    src/                             React 19 + TypeScript interface
      App.tsx                        shell, focus mode, routing
      components/<area>/             one folder per screen
      components/common/             shell pieces: Sidebar, modals, overlays
      stores/                        zustand stores (persisted to localStorage)
      lib/                           pure logic + tests (*.test.ts)
      types/index.ts                 front-end types
    src-tauri/                       Rust shell (windows, engine launcher, IPC)
      src/main.rs                    all #[tauri::command] handlers
      src/lib.rs                     DEAD CODE: a second builder that never runs
    engine/                          reading engine: Telegram -> SQLite -> AI -> schedule.json
      server/src/
      dist/                          built bundle, generated, do not edit
    shared/types.ts                  the schedule export types both halves agree on
    tools/                           checks and probes — see tools/README.md
      checks/ probes/ diagnostics/ preview/ lib/
    docs/
      audit/                         the defect reports from this run
      ideas.md                       where the star technique can go next
      history/session-1.md           an old transcript, kept for reference
    data/                            engine runtime data (ignored: db, logs, session)
    release/                         the installer goes here
  backup/  logos/  *.json            owner's older material, NOT part of the repo
```

Git origin: `https://github.com/YumIya0606/TheToDo.git`, branch `main`.
Git author: `yuminmeth2008@gmail.com`.

---

## 2. Rules the owner set

- **Nonstop loop.** Find bug -> fix -> verify -> commit -> next.
- **A fix is not done at "it compiles".** Verify in a real browser.
- **Commit after every single fix**, then push at the end.
- **Do not break the UI into a worse state.** Understand how a thing works and
  how it is *meant* to work before changing it. The Focus Mode arc buttons that
  look like they overlap the circle are deliberate: the clip-path makes the trio
  read as one continuous arc, and the buttons paint above the water. Leave them.
- Judges should score 9/10 or better; 9 is a floor, not a target.
- Keep the file system organised; do not leave generated output in the root.
- Ship an installer to `release/`.

---

## 3. How to run things

```bash
cd D:/PROJECTS/TheToDo/TheToDo

npx vite --port 5173                      # needed by every probe
npx tsc -p tsconfig.app.json --noEmit     # front-end types
npx tsc -p engine/tsconfig.json --noEmit  # engine types
npx vitest run                            # 116 tests
npm run check:sync                        # 112 consistency invariants
npm run tauri build                       # installer (cargo is already warm)
(cd src-tauri && cargo check)             # fast Rust check
```

---

## 4. Traps that will waste your time

- **The app does not run in a plain browser.** Outside Tauri every `invoke`
  rejects, so every view unmounts and you see a blank window. That is not a bug.
  `tools/probes/probe-ui.cjs` installs `window.__TAURI_INTERNALS__` before app
  code runs; reuse it.
- **A Tauri window cannot be screenshotted from outside.** PrintWindow on WebView2
  returns black, or — worse — an image scaled by the display's DPR and then cropped
  to the window's logical size, so at 125% the right edge of every screen looks
  missing. That is the capture, not the layout. To look at the installed app, start
  it with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"`
  and use `tools/probes/installed.cjs` (CDP, real app, no stub).
- **`useUIStore` is not persisted.** You cannot seed the current view; click the
  sidebar.
- **The other stores ARE persisted** as `thetodo-<name>` keys. The exact keys:
  `thetodo-task-storage`, `thetodo-notes`, `thetodo-diary-storage`,
  `thetodo-planner-storage`, `thetodo-boosters-v2`, `thetodo-focus-storage`,
  `thetodo-tag-storage`, `thetodo-automation-jobs`, `thetodo-settings`.
  Seeding a guessed key silently does nothing and then every screenshot "proves"
  a screen is empty.
- **Chrome refuses a top-level navigation to a `data:` URL.** Write the HTML to a
  file and navigate to `file:///`.
- **React listens at the root**, so an event dispatched on `document` never
  reaches an input's own handler. Dispatch on `document.activeElement`.
- **Vite watches only `src/`.** Editing engine/tools/tests does not reload.
- **Sinhala text must survive every edit.** `npm run check:sinhala` guards it.
- **A hidden page gets no animation frames.** Headless Edge reports
  `visibilityState: "hidden"`, so any rAF loop that stops in a hidden window never
  ran, and the focus-tube drain check failed at random (level 83%, one frame). The
  probe now sends `Emulation.setFocusEmulationEnabled`. If a check involving an
  animation is intermittently wrong, suspect this before the animation.
- **StrictMode double-mounts effects on the dev server**, so a capture event can be
  stored twice there and only there. Do not "fix" the app for it; production React
  does not double-invoke effects. The flow says so in its detail line.
- **Escaping a regular expression through a template literal into the page is a
  trap.** Three layers (file, template literal, page string) ate half-escaped
  patterns and the failure looked like a broken feature. Parse with `split` and
  `parseFloat`, or use an element's own attribute (tiles carry
  `title="Episode 39 · 30m · …"`).
- **Click the control, not the word.** "Urgent" is both a filter chip and a priority
  menu item; "Add" is both a commitment button and the banner's "Add 9". Scope to the
  container or the role.
- **Kill what you start.** Every probe, the dev server, the release binary and the
  engine each leave a process behind, and a run that forgets them leaves the owner's
  machine paging. Before ending a session:
  `taskkill //IM thetodo.exe //F`; kill node processes whose command line contains
  `vite` or `server-launcher`; and kill Edge by its profile, not by name —
  `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'HeadlessEdge' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`.
  Child renderers of a headless browser have command lines that do not mention
  `headless`, so filtering on that misses 17 of 18 of them. Delete the matching
  `%TEMP%HeadlessEdge*` and `thetodo-probe-*` profiles too.
- Git reports "dubious ownership" — already fixed with
  `git config --global --add safe.directory D:/PROJECTS/TheToDo/TheToDo`.

---

## 5. The verification stack

| Tool | What it proves |
|---|---|
| `node tools/probes/probe-ui.cjs` | all 14 views mount by clicking the sidebar, expected text present, 19 interactive steps (SilentBoy exits, command palette, and the whole focus timer round trip) |
| `node tools/probes/probe-flows.cjs` | 35 feature steps judged on the *stored result*: create/tick/delete/search a task, a commitment, an off-week, a priority, a note, a diary entry, a tag, an episode, the theme, and Quick Capture across both windows |
| `node tools/probes/zoom.cjs <view> [--region=x,y,w,h]` | one screen at 2× (optionally cropped) — how the copy errors in this list were actually found |
| `node tools/probes/audit-dom.cjs` | nothing off-screen, under 10px, below 4.5:1, unnamed, or overlapping. Exits non-zero. Run at both 1280x800 and 800x600 |
| `node tools/probes/shots.cjs` | a PNG per view plus `_sheet.png`, one contact sheet of everything |
| `node tools/probes/dom.cjs <view> <sel>` | the actual DOM/geometry of a screen |
| `node tools/probes/installed.cjs --health` | the *installed* app: nothing overflows its window, plus `--zoom=1.3` and `--shot=<path>` |
| `npm run check:store` | a re-read can correct a stored message (the is_post flag) |
| `npm run check:prune` | narrowing the reading window frees readings and keeps the calendar |
| `npm run check:all` | all of the above, in one go — run this before every commit |
| `npx vitest run` | pure logic, 125 tests |
| `npm run check:sync` | the two halves agree, plus performance and data-safety invariants |

Judge screenshots with `look_at_image`. A `look_at_image` read is worth more than
ten minutes of guessing from code.

**Current state: audit-dom clean at 1280x800, 1536x792, 1024x640, 800x600 and at
115/130/150% interface scale; probe 14/14 views + 19/19 steps; probe-flows 75/75
feature steps; 143 tests; the installed build passes `installed.cjs --health` and
`--zoom=1.3`, and its tray (close hides, tray restores, Quick Capture's Open TheToDo
button restores) was verified against the packaged binary.

---

## 6. Release

```
release/TheToDo_2.0.0_x64-setup.exe     NSIS installer
release/TheToDo_2.0.0_x64_en-US.msi     MSI
release/README.txt                      what it is, what to set up first (tracked)
```

```bash
npm run tauri build
cp src-tauri/target/release/bundle/nsis/TheToDo_2.0.0_x64-setup.exe    src-tauri/target/release/bundle/msi/TheToDo_2.0.0_x64_en-US.msi release/
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"    ./src-tauri/target/release/thetodo.exe &
node tools/probes/installed.cjs --health      # must PASS
node tools/probes/installed.cjs --shot=tools/shots/_installed.png
```

The installers are gitignored; `release/README.txt` is tracked. Cargo is warm, so
a rebuild after a front-end change is about four minutes.

---

## 7. Fixed in this run (do not re-report)

**Shell / engine / Rust**
1. `<DueWatcher />` was a bare expression in `App()` — no reminder had ever fired.
2. Engine bound every interface with wildcard CORS. Now loopback only, an origin
   allowlist, and a Host check.
3. `syncAll` had no try/finally: one throw left `running` true for ever.
4. Cross-check passed `limit 0` — it deleted stored readings and processed none.
5. Sync/analyse/cross-check answered `ok` no matter how the run died.
6. A rejected API key stayed in rotation; replacing a key kept the old verdict.
7. Re-analysis passed `channel: undefined` to the prompt (hidden by `as never`).
8. A failed verification was charged to the *next* key, not the one used.
9. Engine shutdown hung while the app's SSE stream was open.
10. `event_end_time` was written and then discarded by both mappers.
11. The engine child was never tracked or killed; quitting orphaned Node.
12. `run_native_script` returned "Success" before the script ran, and dropped args.
13. Credential masking sliced a `&str` by byte offset — panics on any non-ASCII.
14. Dead projection block read a column that does not exist.
15. `shell:allow-execute` for powershell/cmd removed; CSP set.

**Study clock (the reason the app exists)**
16. A focus session lived only in memory: closing the app destroyed it.
17. Reset zeroed the clock with no confirmation and no credit.
18. The stopwatch counted interval callbacks, so sleep/suspend lost time.
19. A session spanning midnight was credited wholly to one day.
20. Focus Mode read analytics under a hand-rolled date that disagreed with writes.
21. The goal box wrote a value `goalFor` never reached.
22. Booster unwatch added nothing back — two toggles of a 60-min video = 120.
23. Overlapping commitments were summed, not unioned.
24. Zero-length block counted as 24h; a backwards block as 23h.
25. An empty timetable produced a 19-hour study goal.

**Data safety**
26. Auto-backup overwrote the manual export with a 4-field snapshot it then refused
    to restore. It also ran from `beforeunload`, which cannot await, and ignored
    the Settings switch.
27. The tag field remounted on every keystroke (declared inside the render body).
28. Editing a task lost typed fields when the record was replaced underneath.
29. Ctrl+K opened over open forms and could discard an edit.
30. Quick Capture said "Captured" and cleared the text even when nothing saved.
31. Notes printed their own HTML and entities; no empty state existed.
32. `clearStaleClassWork` deleted completed class work from any date, including
    today, while the button counted only unticked items.

**Visual / measured**
33. `text-slate-500`/`600` were 3.69:1 and 2.32:1 on navy — the app's secondary
    text tokens, used on every screen. They are now `#8b98ac` and `#7d8a9e`, which is
    6.0:1 and 5.0:1. **A trap for reviewers:** those overrides live in
    `src/index.css`, so measuring the class name against Tailwind's default palette
    reports 2.3:1 for text that is actually fine. Measure `getComputedStyle`, or run
    `npm run check:dom`.
34. BoosterGrid reserved one tile's height for a row that could wrap to two: at
    800x600 every row was drawn on top of the next (365 overlapping tiles).
35. Kanban declared 1000px minimum width inside a 928px area.
36. Shared Button/Input were emerald in a cyan app; white on emerald-600, 3.65:1.
37. SilentBoy's footer was slate-800 on black: 1.39:1.
38. 8/9/9.5px text raised to 10px; nameless buttons and inputs named; 14x14
    targets enlarged.
39. List headers read as struck through (hairline rule in a baseline-aligned row).
40. Class-imported tasks showed the class name twice; raw URLs showed as text.
41. Dashboard was four counters and an empty half-window; a subtask checkbox
    called an empty `onChange`.
42. Clearing the booster "fix count" field asked for zero episodes and deleted the
    whole series; marking a range rewrote the length of already-watched episodes.
43. Booster watch time double-counted across tick/untick and survived reset and
    shrink. Episodes now carry what they credited and to which day.
44. `useSchedule` threw on a `schedule.json` without `boosterPlan`, between
    setting the data and clearing the loading flag, so Classes silently froze.
45. "Up to date" was announced for a run that understood 4 of 10 messages.
46. "Add to Planner" on an undated event built `days: [NaN]`.
47. A per-channel fetch reported success when the engine was busy and had skipped it.
48. **The interface scale clipped the right-hand column of every screen**: the shell
    used `100vw`, which under `zoom` resolves unzoomed and is then zoomed again —
    at 130% the app was ~380px wider than its window.
49. Tag colour swatches shrank to 5px-wide targets at 150% scale (missing `shrink-0`).
50. The overview counted six weeks of dead class work as "overdue", filling "what is
    next" with "Join the Zoom session at 19:00 today" from September.
51. The contact sheet was cropped by an estimated height, so the last row of
    screenshots looked like screens with their bottoms cut off.

**Engine**
52. "Try it" on a connection marked the wrong key: it went through the connection's
    real pool (which picks its own key) and recorded the verdict against the key it
    named, so one press could revive a revoked key and reject a working one.
53. Stop could not stop a fetch and said it had; the abort signal was checked and
    never passed. One controller per run now, and the note only appears when
    something was actually interrupted.
54. "Refresh groups" could never fix the rows it exists to remove: a normal sync
    asks only for newer messages, and `storeMessages` dropped a re-read that
    identified chat instead of writing the correction.
55. `PATCH /api/keys/:id` returned every provider key in plaintext.
56. "Verify these readings" deleted the readings and then re-read whatever was
    newest and pending, which need not include them.
57. `GET /api/links` answered 500 with no query string — the call the app makes.
58. Narrowing the reading window left cross-check verdicts behind.
59. `src-tauri/src/lib.rs` was a dead second builder with SQLite migrations for a
    database nothing opens; it read as the schema of record and was wrong.

**Classes / planner / backup**
60. "Add to Planner" required an end time, and no real export has one: the screen's
    only write action could never appear (22 of 22 events, measured).
61. The Classes tab said "Classes (0)" above twenty rows and cut the list silently.
62. The status pill printed the engine's own word, lowercase, beside English copy.
63. The Classes time column was 56px, so every real range wrapped and rows had
    unequal heights.
64. The study plan printed the same question list twice in one card.
65. "Add N classes" replaced a hand-made timetable when the setup guide had been
    dismissed, against the promise printed on the button.
66. "Not this week" applied only when the date queried was today and never
    expired — one break became every week.
67. The booster pointer was deduped on episode and tute only, so a repost of the
    same episode with new questions reached nobody.
68. The backup claimed it had reached the browser downloads when the download had
    also failed; a restore claimed success while skipping sections.
69. The import screen rejected backups of `planner`, `boosters`, `focus` or `tags`
    as "Invalid file format" although its own restore handles all four.

**The shell (tray, windows)**
70. Closing the window ended the app, with nothing left on screen to click: no tray
    icon, no way back. It hides to the tray now, and only the tray's Quit exits.
71. Quick Capture had no way to the main window — the overlay is where a student
    starts and the list is where the thought goes.

**Focus / the hour circle**
72. `displayedRef` was an object literal rebuilt each render, so the drain loop
    read a stale value and the tube froze below its old level while scheduling
    frames forever. Measured: 109 frames, stuck at 81%.
73. The app committed the session on `visibilitychange`, which fires on the way
    back too — alt-tabbing mid-hour banked the session, stopped the timer and
    emptied the circle.
74. Minutes rounded the remainder on its own: 3599 s printed "60m".
75. `repairAnalytics` never incremented its invalid counter, so it always said 0.
76. A message's identity included the route it arrived on, so the same announcement
    fetched by the account and by the public preview was stored twice, read twice
    and drawn twice.
77. A session paused overnight was credited wholly to the new day, because a
    restored stopwatch has no live start time and the midnight split measured from
    "now".
78. Opening the planner on another day rewrote today's study goal.
79. Provider timeouts raced a timer against a live fetch: the socket stayed open and
    the model kept generating. Requests carry an AbortSignal now.

**Found by reading every screen at 2×, and by driving every feature**
80. "1 older class task left out — they are past their week": one task is not "they".
81. "What is next" listed a struck-through completed task under the All chip.
82. A toast at top-right covered the search field for its six seconds, and while it
    was there it swallowed clicks meant for it. Bottom right now, and click-through.
83. Ticking a task was hidden behind a hover — the primary action of a to-do list.
84. Kanban titles were cut to about twelve characters by a single-line ellipsis in a
    column a third of the window wide; and the lanes said "1 tasks".
85. The Eisenhower matrix put the same task in two quadrants: "Do First" and
    "Delegate" filtered the same priority list. Five tasks filled six slots.
86. The planner printed "You have 4 of 11" above "Add the 9 you are missing" — two
    numbers that cannot both be true, because one counted Sleep as a class.
87. "18h free × 80% study intensity = 12h" — the product is 14h 24m; the twelve-hour
    ceiling produced the 12 and was never mentioned.
88. "1h 31m of 10h 5m studied" read backwards, and disagreed with the goal above it.
89. The diary said "encrypted" in three places. It was plain text in the app's own
    storage, and the "password hash" field held the password.
90. Notes dated "12/3/2026" in a US order while every other date in the app is en-GB.
91. The locked-entry prompt used a native alert, which blocks the window.
92. Engine failures were shown verbatim: "failed to invoke engine_request".
93. The SilentBoy hint said ⌘N on a Windows app.
94. The tank stopped animating in a hidden window and never restarted, so a session
    finished while the app was in the background left the old level on screen.
95. "Add to Planner" returned early whenever a class had no announced end time, which
    is nearly every real event — the most-used control on Classes was a no-op.
96. A task could not be opened from the list, the board or the matrix: the only door
    was Ctrl+K, and the subtasks live in that sheet.
97. A note could not be deleted. The only bin in the app was in `NoteTree`, which
    nothing renders.
98. The diary stored the password verbatim in a field called `passwordHash`, and the
    diary is exported in backups. It is PBKDF2-SHA256 now.
99. The automation sheet's Create Job did nothing when a required field was empty.
100. "Mark a range as watched" was disabled unless a duration preset had also been
     chosen, which nothing on screen said — so a perfectly filled range did nothing.
101. Two probe lessons, recorded so they cost nothing twice: `/d/` inside a template
     literal reaches the page as `/d/`, and writing `el.value` can leave React's state
     empty while the field shows text (use `Input.insertText`).
---

## 8. Ideas for what comes next

`docs/ideas.md`. Short version, in the order I would build them: a recall gate
before a star is banked, the exam clock in the same circle, 10-minute "sips",
then a question-level mastery map from the teacher's own instructions.

---

## 9. Changelog

Newest last.

- `tools/probes/shots.cjs`, `tools/probes/audit-dom.cjs`, `tools/probes/dom.cjs`,
  `AGENTS.md`, `tools/README.md`
- engine, Rust and permission fixes (§7.1-15)
- study clock fixes (§7.16-25) + `src/lib/studyTime.test.ts`
- data-safety fixes (§7.26-32)
- measured visual fixes (§7.33-41)
- file system reorganised: `tools/` split by job, `session-1.md` to docs/history,
  `water-preview` out of `src/`, `telegram-creds` into `settings/`
- booster ledger, Classes honesty, interface-scale fix (§7.42-51)
- `tools/`: screenshot seed carries boosters and study history; `shots.cjs` emits a
  full-height contact sheet; `audit-dom.cjs` takes `--zoom`
- `tools/probes/installed.cjs` + `npm run check:installed`: verify the packaged app
- `release/` holds the NSIS installer, the MSI and a README for the person installing
