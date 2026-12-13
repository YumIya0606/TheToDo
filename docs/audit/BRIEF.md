# Audit brief — TheToDo

You are auditing a working desktop study-planner (React 19 + TypeScript + Tauri 2 +
a Node/TS "reading engine"). It builds and its 103 tests pass, so **"it compiles"
is not a finding**. Nobody has systematically hunted for defects. That is your job.

Repo root: `D:/PROJECTS/TheToDo/TheToDo`

## What counts as a finding

Only things that are *actually wrong* and that you can point at:

- a line that runs on the wrong data, or produces a wrong result
- a user action that silently does nothing, or loses data
- a state update that mutates, or a stale closure, or an effect missing a dep that
  matters
- a race, a leak (listener/timer/interval never removed), an unbounded growth
- an error path that swallows the error and leaves the UI claiming success
- a security problem (injection, path traversal, secrets in logs, command exec)
- Windows-specific file/path handling bugs
- dead code that shadows or duplicates a live implementation, and so will silently
  diverge

## What does NOT count

- style, naming, formatting preferences
- "consider extracting a helper"
- "add a comment here"
- anything you have not read the surrounding code for
- invented APIs. If you are not sure, say you are not sure.

## Output

Write your report to the file named in your task, as markdown, one row per
finding. No preamble. Use exactly this shape:

```
## <n>. <one-line title>
- file: <path>:<line>
- severity: critical | high | medium | low
- what happens: <the actual wrong behaviour, in one or two sentences>
- why: <the code reason — what the code does instead>
- fix: <the smallest correct change>
- how to verify: <a command, a click path, or a test that would fail today>
```

Order by severity. Cap at 25 findings; if you find more, keep the 25 worst and say
how many you left out. If a file is fine, do not mention it.

## Traps in this repo (so you do not waste a turn)

- The app **cannot run in a plain browser**: outside Tauri every `invoke` rejects
  and every view unmounts. `tools/probe-ui.cjs` installs a stub. Do not report
  "the screen is blank in Chrome" as a bug.
- `tools/shots.cjs` screenshots all 14 screens; `tools/dom.cjs <view> <selector>`
  dumps real DOM. Both need `npx vite --port 5173` running first.
- Stores persist to localStorage as `thetodo-<name>-storage`.
- `AGENTS.md` lists bugs already known. Do not re-report those.
- Do not edit any file. You are read-only. Report only.
