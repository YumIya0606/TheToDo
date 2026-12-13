# tools/

Everything here is a check or a probe: it asks the app a question and prints the
answer. Nothing here ships inside the desktop app.

```
tools/
  checks/         consistency across the two halves of the project
  probes/         drive the real app in a browser and report what it shows
  diagnostics/    start, stop and inspect the reading engine
  preview/        the focus-mode water, all seven levels at once
  lib/seed.cjs    the data the probes plant in localStorage
  backup-project.ps1
  .out/           generated reports (ignored by git)
```

All the probes need the dev server running, because they load the real interface:

```bash
npx vite --port 5173
```

## Why the probes use a stub

The interface is a Tauri webview. Outside Tauri every `invoke` rejects, so every
screen unmounts and the window is blank — which looks exactly like a broken app.
`probes/probe-ui.cjs` installs `window.__TAURI_INTERNALS__` before any app module
evaluates and answers the handful of commands the screens call. The other probes
reuse that stub rather than carrying their own copy.

A Tauri window also cannot be screenshotted from outside: `PrintWindow` on WebView2
returns black. That is the other reason everything visual is measured in a browser.

## checks/

| file | question |
|---|---|
| `check-sync.mjs` | do the app and the engine agree about `schedule.json`, and are the performance and data-safety invariants still true? |

## probes/

| file | question |
|---|---|
| `probe-ui.cjs` | does every screen mount by clicking the sidebar, and is the expected text on it? |
| `shots.cjs` | what do all 14 screens look like? writes `shots/<view>.png` and a contact sheet |
| `audit-dom.cjs` | what is off-screen, under 10px, below 4.5:1 contrast, nameless, or on top of something else? |
| `dom.cjs` | what is the DOM of this screen actually made of? (`--text`, `--html`, `--box`, `--offscreen`) |
| `probe-focus.cjs`, `probe-water-rim.cjs`, `shot-water.cjs` | the focus-mode water specifically |
| `bench-water-css.cjs` | how expensive is the water animation? |

`audit-dom.cjs` exits non-zero when it finds anything, so it can gate a commit. A
clean run at both 1280x800 and 800x600 is the bar.

```bash
node tools/probes/audit-dom.cjs
node tools/probes/audit-dom.cjs --width=800 --height=600
node tools/probes/shots.cjs                 # all screens + contact sheet
node tools/probes/shots.cjs list planner    # just these
```

## diagnostics/

| file | question |
|---|---|
| `free-the-port.cjs` | what is holding the dev port, and kill it |
| `diagnose-engine.cjs` | why is the reading engine not answering? |

## preview/

`preview/water-preview.html` shows the focus-mode water at seven levels on one
page, because the app can only show one level at a time and a session four seconds
old fills the circle by a tenth of a percent. Open
`http://localhost:5173/tools/preview/water-preview.html`.
