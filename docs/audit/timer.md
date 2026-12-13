## 1. A focus session is never saved — closing or reloading the app destroys it
- file: src/stores/focusStore.ts:272
- severity: critical
- what happens: `currentSessionSeconds` lives only in memory and only two code paths ever write it to `studyAnalytics`: `setSubject` (focusStore.ts:131) and `resetTimer` (which zeroes it). Pause, leaving Focus Mode, closing the window and refreshing all keep the number in memory but never commit it, so a two-hour session disappears on the next launch.
- why: `partialize` persists only `studyAnalytics`, `dailyGoalMinutes`, `goalOverrides` and `selectedSubject` (focusStore.ts:272-277), so the stopwatch is not even restored, and nothing calls `addManualTime(subject, currentSessionSeconds, dayKey())` when the timer stops. `resetTimer` (focusStore.ts:118) sets `currentSessionSeconds: 0` unconditionally.
- fix: commit before zeroing — make `pauseTimer` / `resetTimer` first `addManualTime(selectedSubject, currentSessionSeconds, dayKey())` when `currentSessionSeconds > 0 && selectedSubject`, and add a `visibilitychange`/`beforeunload` (or Tauri close-request) commit in `App.tsx` next to the timer effect at App.tsx:416-419.
- how to verify: start a session for Combined Maths, let it run 60 s, close and reopen the app (`npx vite --port 5173` + `node tools/probe-ui.cjs` for a reload), open Study analytics: today's Combined Maths reads 0 s, expected 60 s.

## 2. The reset button silently throws away recorded study time
- file: src/App.tsx:606
- severity: high
- what happens: one click on the reset control (`onClick={resetTimer}`) sets the stopwatch back to 0:00:00 with no confirmation and no credit; an hour of studying becomes nothing, and there is no undo because it was never persisted.
- why: `resetTimer` (focusStore.ts:118-119) is `set({ currentSessionSeconds: 0, isRunning: false })` — it does not route the elapsed seconds through `addManualTime`, despite the doc comment on line 50 saying "Abandon the current un-saved session". The UI therefore offers a destructive action presented as a neutral "reset".
- fix: either commit before resetting (see finding 1), or require a confirm dialog when `currentSessionSeconds > 60` and label it "Discard session".
- how to verify: run the timer to 01:00, click reset at App.tsx:606, then look at `localStorage['thetodo-focus-storage']`: `studyAnalytics` has no entry for today, so the minute is gone.

## 3. Study time is counted in interval ticks, not elapsed wall-clock time
- file: src/App.tsx:418
- severity: high
- what happens: if the machine sleeps, the WebView is suspended or the interval is throttled, ticks stop and the real study time is lost from the stopwatch; the counter only ever advances one second per callback.
- why: `setInterval(() => tick(), 1000)` (App.tsx:416-419) with `tick` doing `currentSessionSeconds + 1` (focusStore.ts:149-153) assumes every callback arrives exactly 1000 ms apart. Nothing compares against `Date.now()` at start, so drift and dropped ticks are unrecoverable, and a resume after sleep shows the same 0:42:10 that was on screen before the lid closed.
- fix: store `sessionStartedAt` (ms) and `accumulatedSeconds`, and on each tick set `currentSessionSeconds = accumulated + Math.floor((Date.now() - sessionStartedAt) / 1000)`; on `visibilitychange` recompute the same way.
- how to verify: start the timer, note the time, sleep the machine for 5 minutes, wake it: the display has advanced ~5 ticks instead of ~300; the analytics total for the day is short by the same amount.

## 4. Unticking a watched booster episode never subtracts the time, so minutes double up
- file: src/lib/boosterStudy.ts:42
- severity: high
- what happens: marking episode 1 of a 60-minute series watched adds 60 min to AL Physics; unticking it adds nothing back; ticking it again adds another 60. Two toggles of one 60-minute video leave 120 phantom minutes on today's physics total. The same applies to `reset` (boosterStore.ts:108) and to shrinking an episode's length with `setMinutes`.
- why: `addManualTime(PHYSICS_SUBJECT, delta * 60, ...)` passes a negative `delta` for the unwatch case, and `addManualTime` clamps it with `Math.max(0, Math.floor(seconds))` (focusStore.ts:165), so every negative delta becomes a no-op instead of a subtraction.
- fix: in `applyBoosterChangeWithStudy`, subtract explicitly: when `delta < 0` call a store action that reduces the day's total (e.g. a new `subtractTime` using `Math.max(0, current + delta * 60)`), or store booster minutes under their own key and derive the total instead of mutating the day total.
- how to verify: tick, untick, tick episode 1 (60 min) in the booster tracker, then read `localStorage['thetodo-focus-storage']` → `studyAnalytics[today]['AL Physics'] === 7200` instead of `3600`.

## 5. A session that crosses midnight is credited entirely to one day
- file: src/stores/focusStore.ts:127
- severity: high
- what happens: studying 23:20–00:10 and then switching subject at 00:10 puts all 50 minutes on the new day and nothing on the day that just ended; a session started before midnight and never committed before the app closes (finding 1) is lost entirely. The star tank at App.tsx:320 also drops the pre-midnight seconds the moment the render's date string flips.
- why: the commit in `setSubject` computes the destination key once, at commit time — `const date = todayKey()` (focusStore.ts:127) — and `currentSessionSeconds` carries no date or start timestamp, so the elapsed span has no way to be split across two day keys.
- fix: record `sessionDayKey` when the session starts and, on commit, split the elapsed seconds at the midnight boundary, writing the earlier part to `sessionDayKey` and the remainder to `dayKey()`.
- how to verify: with the machine clock set to 23:58, run the timer 4 minutes, switch subject: `studyAnalytics` shows today's 240 s and yesterday's 0 s (expected 120/120).

## 6. The Focus screen reads analytics under a hand-rolled machine date, while every write uses `dayKey()`
- file: src/App.tsx:425
- severity: high
- what happens: the silent Focus Mode reads `studyAnalytics[todayKey]` from a date built inline from `new Date()` (App.tsx:424-425, and again at App.tsx:316 for the star tank). Every write goes through `dayKey()` → `appToday()`, which prefers the engine's Colombo date. When the two disagree — the exact scenario `src/lib/today.ts` was written to prevent — the tank shows 0 and no stars for time that was correctly recorded. Between 23:59 and 00:01 it flips a day ahead of the engine for the rest of the minute.
- why: two independent definitions of "today": `const todayKey = \`${now.getFullYear()}-…\`` at App.tsx:425 and the store's `dayKey()`/`appToday()` (focusStore.ts:78-82, lib/today.ts:73-75). The comment in `today.ts` says the engine's answer must win, but these two render paths bypass it.
- fix: replace the inline date at App.tsx:316 and App.tsx:424-425 with `useAppToday()` (already exported from `@/lib/today`) or `getTodayKey()` from the focus store.
- how to verify: call `setEngineToday('2026-01-02')` from the console while the machine clock says 2026-01-01, seed 600 s for `2026-01-02` in `thetodo-focus-storage`, reload: the tank shows 0 for that session.

## 7. The "Daily goal" box is ignored whenever the planner has ever derived a goal
- file: src/components/common/AnalyticsModal.tsx:144
- severity: high
- what happens: typing a goal in Study analytics looks like it saves (the field keeps the value, the caption promises "a fixed target you choose") but nothing else in the app honours it, so the goal bar and the subject split never change.
- why: `setDailyGoal` with no date writes `dailyGoalMinutes` only (focusStore.ts:205), while `goalFor` returns `derivedGoalMinutes` first and only falls back to `dailyGoalMinutes` when derived is 0 (focusStore.ts:188-195). The planner pushes a non-zero derived goal on every mount (PlannerView.tsx:141-144), so the fallback is effectively unreachable.
- fix: have `setDailyGoal` for today write a per-day override (`goalOverrides[todayKey()] = value`), which `goalFor` already checks first, and keep `dailyGoalMinutes` as the pre-planner default.
- how to verify: open Study analytics, set the goal to 300, close, open Focus Mode: the goal still shows the planner's derived value (`goalFor()` from the store), not 300.

## 8. Time studied with no subject selected is charged to whichever subject is picked next
- file: src/App.tsx:564
- severity: medium
- what happens: clicking the selected subject deselects it (`setSubject(name === selectedSubject ? null : name)`) while the timer keeps running. Those seconds accumulate with no owner — the Focus screen shows 0 stars and 0 subject total meanwhile — and the first commit chance is lost because the commit path requires a previous non-null subject. When a subject is finally chosen and later switched away from, the whole block, including the null-subject minutes, is written to it.
- why: `setSubject` only commits when `prev && session > 0 && prev !== subject` (focusStore.ts:131). With `prev === null` the else branch is taken (focusStore.ts:139-141), which changes only `selectedSubject` and leaves `currentSessionSeconds` running.
- fix: when unselecting with `session > 0`, commit to the old subject first (or refuse the deselect and pause the timer).
- how to verify: select AL Physics, run 30 s, click it again to deselect, wait 30 s, select Combined Maths and then AL Chemistry: `studyAnalytics[today]['Combined Maths']` is 60 s, though 30 s of it was studied with no subject selected.

## 9. Browsing another day in the planner overwrites today's study goal
- file: src/components/planner/PlannerView.tsx:141
- severity: medium
- what happens: opening the planner on a light Sunday or a heavy Tuesday, or tapping an arrow to another day, pushes that day's free-time × intensity into a single global `derivedGoalMinutes`. Today's goal bar, the analytics bar and `goalFor(date)` for every other date then measure against the browsed day's budget.
- why: `useEffect(() => { setDerivedGoal(derivedGoal); }, [derivedGoal, setDerivedGoal])` (PlannerView.tsx:141-144) writes one scalar for the whole app, but `derivedGoal` is computed from `freeMinutesForDay(commitments, day, selectedDate)` for the selected date (PlannerView.tsx:129), and `goalFor` applies that same scalar to any date (`focusStore.ts:188-195`).
- fix: only call `setDerivedGoal` when `tKey === todayKey()`, and make `goalFor(date)` compute that date's own budget (or key derived goals by date).
- how to verify: with a school day selected, note the goal value; arrow forward to Sunday and re-open Focus Mode: the goal changed to Sunday's derived number for today's bar.

## 10. An empty timetable produces a 19-hour study goal with no warning
- file: src/stores/plannerStore.ts:207
- severity: medium
- what happens: with no commitments, `freeMinutesForDay` returns 1440 and `studyBudget` returns 1152 min, so the plan asks the student to study 19h 12m that day and the Focus goal bar can never fill. With commitments accidentally zeroed (see finding 11) the same absurdity appears.
- why: `return Math.max(0, 24 * 60 - used)` (plannerStore.ts:207) has no notion of "no data yet" versus "completely free", and `studyBudget` (plannerStore.ts:228-230) multiplies straight through. `allocateSubjects` also returns `[]` when `enabled` is empty (`weights.reduce(...) || 1`, plannerStore.ts:240), silently producing no split at all.
- fix: treat `commitments.length === 0` as "unknown" and fall back to the fixed `dailyGoalMinutes` (or cap the derived budget at a sane maximum such as 8h) until at least one commitment exists.
- how to verify: `freeMinutesForDay([], 1)` → 1440 and `studyBudget(1440, 0.8)` → 1152 (see `src/lib/timetable.test.ts`, which asserts only the 240-minute case at line 106); open the planner with no commitments and read the goal header.

## 11. Overlapping commitments are summed, not merged, so free time can hit zero
- file: src/stores/plannerStore.ts:203
- severity: medium
- what happens: school 07:30–13:30 plus a tuition class 12:00–14:00 subtracts 360 + 120 = 480 min instead of the true 390, and two blocks that merely overlap by an hour can drive the day's free time to 0 and the goal to nothing.
- why: `dayCommitments(...).reduce((sum, c) => sum + commitmentDuration(c), 0)` (plannerStore.ts:203-206) adds durations without computing the union of the intervals.
- fix: build the merged interval list for the day (sort by start, coalesce overlaps) and sum the merged lengths.
- how to verify: `freeMinutesForDay([{startTime:'07:30',endTime:'13:30',days:[1]},{startTime:'12:00',endTime:'14:00',days:[1]}], 1)` → 960, expected 1050.

## 12. A commitment whose end equals its start blocks the whole 24 hours
- file: src/stores/plannerStore.ts:182
- severity: low
- what happens: a block typed as 08:00–08:00, or any end before its start, is read as an overnight block: equal times give 1440 min and 10:00→09:00 gives 1380 min, so a single typo swallows the entire day and the study goal drops to 0.
- why: `let dur = end - start; if (dur <= 0) dur += 24 * 60;` (plannerStore.ts:181-183) treats every non-positive duration as a midnight wrap, including zero (a zero-length block, which should stay 0) and clearly invalid reversed times.
- fix: handle `dur === 0` as 0, and only wrap when the intent is genuinely overnight (e.g. start ≥ 18:00 and end ≤ 06:00); otherwise clamp to 0 or flag the row in the UI.
- how to verify: `commitmentDuration({startTime:'08:00',endTime:'08:00'})` → 1440 today; add that block in the planner and the day's budget reads 0.
