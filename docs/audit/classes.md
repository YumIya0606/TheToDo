## 1. A schedule.json without `boosterPlan` makes `refresh()` throw before any error path runs, so the Classes screen silently stops updating
- file: src/lib/useSchedule.ts:63
- severity: high
- what happens: reading a schedule export that has `events` but no `boosterPlan` (older build, hand-edited file, engine export written by an earlier version) throws a TypeError out of `read()`. Line 62 has already cleared the error and line 61 already swapped in `data`, so the failure branch at line 67 and `setLoading(false)` at line 70 never run: no error is shown, `loading` stays true forever, and the callers' `await` rejects.
- why: `loadSchedule` only validates the events array (`src/lib/classRadar.ts:116` — `if (!data || !Array.isArray(data.events))`), but `read` then calls `applyPointer(r.data.boosterPlan)` unguarded, and `toStudyPointer` does `[...plan].sort(...)` (`src/lib/classRadar.ts:203`), which throws on `undefined`. Lines 60-70 have no try/catch, so the throw escapes between `setData` (line 61) and `setLoading(false)` (line 70). The file's own comment in ClassesView ("a schedule file written by an older build can be missing a count, and one absent number should not take the whole screen with it") only covers numbers, not arrays.
- fix: `applyPointer(Array.isArray(r.data.boosterPlan) ? r.data.boosterPlan : [])` and wrap the body of `read` in try/catch/finally so `setLoading(false)` and `setError(msg)` always run; also normalise in `loadSchedule` (`data.boosterPlan = Array.isArray(data.boosterPlan) ? data.boosterPlan : []`).
- how to verify: point `classRadarPath` at a copy of a real export with the `boosterPlan` key deleted, open Classes, press Refresh — today the promise rejects and nothing new renders; `node tools/probe-ui.cjs` would fail if the seed used such a file. A unit test calling `useScheduleFeed().refresh()` against that fixture would reject today.

## 2. The Refresh button can never be re-enabled: `doRefresh` has no try/finally
- file: src/components/classes/ClassesView.tsx:93
- severity: high
- what happens: if `refresh()` rejects once (finding 1, or any throw from `onRead`/`applyPointer`), `setRefreshing(false)` at line 96 is skipped. The button stays `disabled={refreshing}` (line 193) showing "Reading…" (line 199) for the life of the component, and the failure is never reported to the student. `ChannelsPanel.onChanged` and `EngineStatus.onFinished` also call this same function, so a background failure can wedge the button without the student clicking anything.
- why: `setRefreshing(true); await refresh(); setRefreshing(false);` — cleanup is on the success path only. There is no `catch` that sets `error`/`toast` either, so the only visible trace of a failed read is a permanently spinning spinner.
- fix: `try { await refresh(); } catch (e) { setError((e as Error).message); } finally { setRefreshing(false); }`.
- how to verify: delete `boosterPlan` from the configured schedule path (or make `engine_schedule_path` resolve to a non-JSON file with an `events` array), open Classes, click Refresh: the label sticks on "Reading…" and stays disabled after the round-trip.

## 3. The "run finished" note and desktop notification claim success even when messages failed to read
- file: src/components/classes/EngineStatus.tsx:143
- severity: high
- what happens: a run that read 4 of 10 messages and failed 6, or was throttled on most of them, still announces `Read 4 of 10 messages. Your classes and study plan are up to date.` — both in the panel (`note`) and in the OS notification (line 148). The Classes/study plan are in fact missing six messages.
- why: `const summary = progress.problem ? \`Stopped early: ${progress.problem}\` : \`Read ${progress.ok} of ${progress.total} messages... up to date.\``. The engine only sets `problem` for a breaker trip, an all-failed run or a projection failure (`engine/server/src/pipeline/sync.ts:487-497`: `problem` is `null` when `processed > 0 && okCount > 0`). `progress.failed` and `progress.rateLimited` are present on the payload (`sync.ts:551-552`) and are used 40 lines later for the inline line but ignored by the summary.
- fix: only use the "up to date" wording when `progress.failed === 0 && progress.rateLimited === 0`; otherwise say e.g. `Read 4 of 10 — 6 failed, still to read. Press Understand to retry.` and pass the same string to `notify`.
- how to verify: with no AI key configured, run Understand on a queue with several pending messages; the completion note/notification says the plan is up to date while `remaining`/`failed` are non-zero.

## 4. "Clear past class work" deletes more tasks than the count it shows, and the label misstates the cut-off
- file: src/components/classes/ClassesView.tsx:229
- severity: medium
- what happens: the banner says "3 class tasks from before this week, still unticked", but the button removes **all** past-dated class tasks, ticked ones included, and also anything due yesterday (which is not "before this week"). A student who finished yesterday's paper loses the record while the screen implied only unticked work was at stake.
- why: `staleCount` (line 102-111) filters `t.status !== 'completed'`, while `clearStaleClassWork` (`src/stores/taskStore.ts:203-222`) keeps nothing but `origin !== 'class'`, undated, or `dueDate >= beforeDate` — completion is not consulted, deliberately (`taskStore.ts:212-217` comment). The cutoff passed is `today` (line 234), i.e. "before today", not "before this week".
- fix: make the two agree — either count with the store's rule (drop the `status !== 'completed'` filter and use a week start as the cutoff), or have `clearStaleClassWork` accept a predicate so completed past work is kept; correct the label to "from before today".
- how to verify: seed one class task due yesterday with `status: 'completed'` and one due today, open Classes — the banner reads "1 class task from before this week, still unticked", and pressing it also deletes the completed one (~`thetodo-task-storage` loses both rows).

## 5. "Add to Planner" on an event with no date creates a weekly commitment on `days: [NaN]`
- file: src/components/classes/ClassesView.tsx:151
- severity: medium
- what happens: an event with `date: null` but `startTime`/`endTime` set passes the `canAdd` test and, when clicked, appends a planner commitment whose `days` is `[NaN]`. It never shows on the timetable (no weekday matches) but does appear in the planner commitments list, blocking the real one via the `known` key.
- why: `days: [new Date(\`${e.date}T00:00:00\`).getDay()]` — with `e.date === null` the string is `"nullT00:00:00"`, an Invalid Date, and `getDay()` returns `NaN`. `addToPlanner` (line 144) guards only `startTime`/`endTime`; `canAdd` in `EventRow` guards the same two fields and reads `inPlanner`/`alreadyAdded`, never the date. `RadarEvent.date` is typed `string | null` and `isUpcoming` (`src/lib/classRadar.ts:158`) pushes null-dated rows into the "Recent" list, where they are still rendered with an Add button.
- fix: `if (!e.date || !e.startTime || !e.endTime) return;` in `addToPlanner`, and add `Boolean(e.date)` to `canAdd`.
- how to verify: hand-write a schedule export with `{ "date": null, "startTime": "15:00", "endTime": "17:00", ... }` on one event, open Classes → it appears under Recent, Add to Planner is offered, and after the click `usePlannerStore.getState().commitments` ends with `days: [null]`-ish `[NaN]` (serialises to `null`).

## 6. Per-channel and "Fetch new" report success when the engine ignored the request because a run was already going
- file: src/components/classes/ChannelsPanel.tsx:153
- severity: medium
- what happens: clicking the per-channel send button (or "Fetch new", line 209) while any sync/analysis is in flight shows `@x fetched. Use Understand to turn it into classes and tasks.` / `Fetched every enabled channel.` although nothing was fetched. `onChanged()` then refreshes an unchanged schedule, reinforcing the false success.
- why: `/api/sync` answers `{ ok: true, started: true }` unconditionally (`engine/server/src/index.ts:826`) after `void syncAll(...)`, and `syncAll` returns immediately when busy: `if (progress.running) return { ...progress };` (`engine/server/src/pipeline/sync.ts:133`). `engine.sync()` resolves on that body (`src/lib/engine.ts:153`), so `syncOne` treats an unstarted sync as done and prints the success message.
- fix: make the route honest — `if (isSyncRunning()) return res.json({ ok: false, busy: true })` (mirroring `/api/analyze`, which already returns `alreadyRunning: true`), and have `syncOne`/the Fetch handler show "already reading, this was not started" when `busy` is set.
- how to verify: start a long run (Understand on a big queue), then click a channel's send icon — the green "fetched" line appears and `last_sync_at` does not change.

## 7. When the engine is down, the Classes screen hides the only "Try again" control
- file: src/components/classes/ChannelsPanel.tsx:98
- severity: medium
- what happens: with the engine not answering, `ChannelsPanel` returns early at line 98 with a static line pointing at Settings, so `<EngineStatus onFinished={onChanged} />` (line 166) never mounts. That component is the only place on this screen that renders the failed-start reason and the retry button (`src/components/classes/EngineStatus.tsx:180-196`, button at :191). After the panel's 20 retries over 30 s (lines 78-95) give up, the screen is left with a dead sentence and no action.
- why: the early `return` sits above the EngineStatus render, so the panel's "not running" path and the app's "could not start / try again" path are mutually exclusive exactly when they are both needed. Settings shows EngineStatus regardless (`src/components/settings/SettingsView.tsx:112`), which hides this from anyone testing from Settings.
- fix: render `<EngineStatus onFinished={onChanged} />` above the `alive === false` early return (or move the return inside the channels block) so the retry affordance survives.
- how to verify: stop the engine process (or block its port), open Classes — no "Try again" button anywhere on the screen; the same panel in Settings does have one.

## 8. Per-channel numbers are read once on mount and then frozen, so the panel and the strip above it can disagree
- file: src/components/classes/ChannelsPanel.tsx:69
- severity: medium
- what happens: messages/understood/links, `last_sync_at` and the "account connected" badge are fetched on mount and after the user's own clicks only. A run that finishes in the background (the engine writes its export itself) updates the "Reading engine" strip via `EngineStatus.onFinished → onChanged → doRefresh`, but the channel cards keep showing the old totals and e.g. "12m ago" — sometimes "0 of 8 read" beside a strip that says "8 understood".
- why: `useEffect(() => { void load(); }, [load])` is the only scheduled read; the only other calls are inside `setEnabled`/`syncOne`/the two inline handlers. `EngineStatus` polls every 2 s (`POLL_MS`, EngineStatus.tsx:43) but `ChannelsPanel` does not, and `fmtAgo` (ChannelsPanel.tsx:424) is evaluated at render time so its relative time also freezes.
- fix: give the panel the same 2 s poll as EngineStatus while it is mounted (or a `useEffect` interval calling `load()`), or have `EngineStatus`'s `onFinished` also trigger `load()` here.
- how to verify: start Understand from Settings, switch to Classes and watch the channel cards: the strip's numbers and the cards stop agreeing once the run completes.

## 9. Three "counts" on the Classes screen are computed from different sources than the lists beneath them
- file: src/components/classes/ClassesView.tsx:320
- severity: low
- what happens: (a) the tab reads `Classes (3)` while the tab renders both the Upcoming list and a Recent list of up to 20 past classes, so the visible list never matches the number; Recent is also silently truncated at 20 with no "and N more". (b) `Stat label="Study plan"` shows `counts.boosterPosts` (line 255) while the tab next to it shows `boosterPlan?.length` (line 321) and the list renders that array — two numbers for one thing on one screen. (c) `Stat label="Understood"` shows `counts.understood` from the export (line 257) while ChannelsPanel shows `totals.understood` summed from live per-channel stats (ChannelsPanel.tsx:181) — again two numbers for one thing.
- why: each number is sourced from wherever it was convenient: the tab counts `upcoming.length` (filtered by `isUpcoming`, which also drops cancelled rows that then appear in Recent), the stat uses the engine's export counts, the panel sums `/api/channel-stats`. Nothing reconciles them and nothing labels which is which.
- fix: count what the tab renders (`upcoming.length + Math.min(past.length, 20)`, with a "showing 20 of N" line), and drive the Study-plan/Understood stats from the same arrays/stats the lists use (or label the export-derived ones "last export").
- how to verify: seed a schedule export with `counts.boosterPosts: 12` and three entries in `boosterPlan` — the stat says 12 and the tab says "Study plan (3)"; add past events and the Classes tab count stays at the upcoming number.

## 10. "Dismiss" on the send-to-tasks banner does not stick; the banner returns on the next task edit
- file: src/components/classes/ClassesView.tsx:309
- severity: low
- what happens: pressing Dismiss clears `drafts`, but the banner reappears the next time anything changes the task list (ticking any task, adding one anywhere in the app) or the planner, because the effect re-derives drafts from the same unchanged events.
- why: the effect at lines 88-91 has `[data, tasks, commitments]` as deps and unconditionally does `setDrafts(draftsFromEvents(...))`, so it overwrites the dismissal. There is no "dismissed for this reading" marker (e.g. the `data.generatedAt`/export identity) to suppress re-derivation.
- fix: keep a `dismissedFor` value set to `data.generatedAt` (or the id of the draft set) on Dismiss and skip the `setDrafts` when it matches.
- how to verify: open Classes with unimported class work, press Dismiss, then tick any task in the To-do list and come back — the "N items with something to do" banner is back with no new reading behind it.
