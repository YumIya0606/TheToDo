# AGENTS.md — read this first

You are working on **TheToDo**, a local-first study planner for a Sri Lankan A/L
student, plus the Telegram reading engine that feeds it. This file is the map, the
rules, and the list of things already known to be broken. Keep it current: if you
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
      src/main.rs                    all #[tauri::command] handlers, ~27 KB
    engine/                          the reading engine (Telegram -> SQLite -> AI -> schedule.json)
      server/src/
      dist/                          built bundle, generated, do not edit
    shared/types.ts                  the schedule export types both halves agree on
    tools/                           checks and probes (see §5)
    docs/                            notes
    data/                            engine runtime data: db, logs, telegram session
  backup/  logos/  *.json            owner's older reference material, NOT part of the repo
release/                             <- the installer goes here (see §6)
```

`D:/PROJECTS/TheToDo/TheToDo` is the git repo. Origin:
`https://github.com/YumIya0606/TheToDo.git`, branch `main`.

Git author must be `yuminmeth2008@gmail.com`.

---

## 2. Rules the owner set for this work

- **Nonstop loop.** Find bug -> fix -> verify -> commit -> next. Do not stop to ask.
- **Judge with the freepi subagent MCP.** A fix is not done at "it compiles".
  Judges must score **9/10 or better** on UI, and separately on backend.
  9/10 is a floor, not a target — keep pushing past it.
- **Commit after every single fix**, then push at the end.
- **Verify with a real browser, not a typecheck.** A screen can typecheck and
  render nothing. See §5.
- **Tidy the file system.** Stray logs, one-off scripts and generated output must
  not sit in the repo root.
- **Ship an installer** to `release/` at the end.

---

## 3. How to run things

```bash
cd D:/PROJECTS/TheToDo/TheToDo

npx tsc -p tsconfig.app.json --noEmit     # types
npx vitest run                            # 103 tests
npx vite --port 5173                      # dev server (needed by the probes)
npm run tauri build                       # desktop installer (slow, ~5-10 min)
```

Engine build: `npm run build:engine`. Engine is bundled into the Tauri app.

---

## 4. Traps that will waste your time

- **The app does not run in a plain browser.** Outside Tauri every `invoke`
  rejects, so every view unmounts. `tools/probe-ui.cjs` installs a
  `window.__TAURI_INTERNALS__` stub before app code runs; reuse it. Do not
  "fix" a blank screen you saw by opening localhost:5173 in Chrome.
- **A Tauri window cannot be screenshotted with PrintWindow** (WebView2 returns
  black). That is why the browser probe exists.
- **`useUIStore` is not persisted.** You cannot seed the current view from
  localStorage; you must click the sidebar like a student would.
- **zustand stores ARE persisted** under `thetodo-<name>-storage`, each with
  `{ state, version }`. Seed those, not the stores directly.
- **Vite watches only `src/`.** Editing engine/tools/tests does not reload.
- **Sinhala text must survive every edit.** `npm run check:sinhala` guards it.
  Never open/edit a file with a tool that rewrites encoding.
- Git reports "dubious ownership" — already fixed with
  `git config --global --add safe.directory D:/PROJECTS/TheToDo/TheToDo`.

---

## 5. Verification tools

| Tool | What it proves |
|---|---|
| `node tools/probe-ui.cjs` | every view mounts by clicking the sidebar, expected text present, no thrown exception |
| `node tools/shots.cjs` | writes `tools/shots/<view>.png` for all 14 screens |
| `npx vitest run` | pure logic |
| `npm run check:sync` | the app's and the engine's schedule types agree |

`tools/shots.cjs` (added during this work) drives the same stub and captures a
PNG per view at 1600x1000. Judge screenshots with `look_at_image`.

---

## 6. Release

The owner wants a ready-to-install file in `D:/PROJECTS/TheToDo/TheToDo/release/`:

```
release/
  TheToDo_2.0.0_x64-setup.exe      NSIS installer
  README.txt                       what it is, what needs setting up first
```

Produced by `npm run tauri build`; the artefacts land in
`src-tauri/target/release/bundle/` and are copied to `release/`.

---

## 7. Known bugs found so far

Statuses: OPEN / FIXED.

| # | Where | Bug |
|---|---|---|
| 1 | `src/App.tsx` | `<DueWatcher />` is written as a bare expression in the `App()` body, never rendered — so **no task or study reminder ever fires**. |
| 2 | `src/components/common/Sidebar.tsx` | Sidebar label reads **"Kaban"** (typo for Kanban). |
| 3 | `src/components/todo/ListView.tsx` | Section headers render **strikethrough** through the descriptor ("past its date", "long-term") — a style leak from completed-task styling. |
| 4 | `src/components/todo/ListView.tsx` / `TaskCard` | Class-imported task shows the class name twice: once as a tag chip, once as a title prefix ("2027 Physics Paper 02 — Attempt the paper"). |
| 5 | `src/components/todo/TaskCard.tsx` | A stray "…" line renders under the description. |
| 6 | global | Low-contrast secondary text on dark: inactive filter chips, section counts, search placeholder. |
| 7 | `index.html` | Favicon points at `/vite.svg`, which does not exist (only `favicon.svg` does). |

---

## 8. Layout of the product (so you do not break it)

- **Focus Mode** is the owner's favourite feature: a water tank that fills over
  one hour of study, with stars earned per completed hour. It is the "1 hour
  star technique". Treat it as the centrepiece; anything that makes studying a
  game belongs here (see `docs/ideas.md`).
- **Classes / reading engine**: Telegram channels -> SQLite -> one AI call per
  message -> `schedule.json` -> the app. The app must render fine with no engine.
- **Data is local.** No network except the engine's own calls.

---

## 9. Changelog of this agent run

Keep appending. One line per landed change, newest last.

- Added `tools/shots.cjs` (screenshot harness) and `AGENTS.md`.
