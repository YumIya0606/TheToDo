## 1. Empty "fix count" field sets the episode count to 0 and destroys the whole series
- file: src/components/boosters/BoostersView.tsx:199-200
- severity: critical
- what happens: Open "N episodes · fix count", clear the box (it is pre-filled with the count, so select-all then Delete is one keystroke away), press Enter or Set. All 140/320 episodes are deleted, together with every watched flag and every custom length. Nothing asks for confirmation and nothing keeps a copy.
- why: `const n = Number(countVal); if (Number.isFinite(n) && n >= 0) setSeriesCount(kind, Math.round(n));` — `Number('')` is `0`, which is finite and `>= 0`, so an empty field is accepted as "set the series to zero episodes". `reduceBoosterAction`'s `setCount` then returns `episodes: renumber(s.episodes.slice(0, 0))` → `[]` (src/stores/boosterStore.ts:98), and that empty array is written to localStorage by the persisted store.
- fix: Reject a blank/zero count in `applyCount` (`const raw = countVal.trim(); if (!raw) return;` and require `n >= 1`), and guard `setCount` in the reducer with `if (!Number.isFinite(a.count) || a.count < 1) return series;`.
- how to verify: `expect(reduceBoosterAction([{id:'speed',name:'',episodes:seedEpisodesForTest(3)}], {type:'setCount',series:'speed',count:0})[0].episodes).toHaveLength(0)` passes today; after the fix it must keep 3. In the app: Boosters → "320 episodes · fix count" → clear → Enter → grid is left with only the "+" tile.

## 2. Undoing watch time credits one day and debits another, and a dropped debit is never retried — so a length change can double-log minutes
- file: src/lib/boosterStudy.ts:41-49 (removal path lands in src/stores/focusStore.ts:254-267)
- severity: high
- what happens: The +minutes go into the day the episode was ticked; the −minutes come out of *today*. On a day whose `AL Physics` entry is smaller than the debit (or has no entry at all), `subtractTime` either clamps to zero or returns the state unchanged, and that forgotten debit is never replayed. Sequence that over-counts: tick ep 5 (60m) day 1 → day 2, today has no physics entry → lower ep 5 to 30m (delta −30, `if (!(subject in day)) return state`, nothing removed) → untick (delta −30, dropped again) → tick at 30m (delta +30). Ledger now holds 90 minutes for an episode that is 30 minutes long. The same clamp silently eats real Focus-Mode minutes: 20 minutes of timer study in `AL Physics` plus a −120m untick deletes the 20.
- why: `applyBoosterChangeWithStudy` diffs `watchedMinutes` of the whole series and applies the difference to `getTodayKey()` with no record of which day each minute was credited on. `subtractTime` is single-day, unclamped only at 0, and returns silently when the subject key is absent, so the correction is lost rather than queued.
- fix: Record the credited minutes per episode (e.g. `creditedMinutes` + `creditedDay` on `BoosterEpisode`) and, on un-watch / length-shrink, subtract from that stored day by that stored amount, clearing the pair afterwards.
- how to verify: Add a test that seeds `studyAnalytics: {}` for today, applies `markRange` or a `setMinutes` shrink, then re-ticks the episode, and asserts the day total equals one episode length. In the app: engine-free path — tick a tile, change its length down and back up on an empty day, then read the physics total on the Analytics screen.

## 3. Reset clears every watched flag but leaves the logged physics minutes in place, and cannot be undone
- file: src/components/boosters/BoostersView.tsx:460 (reducer at src/stores/boosterStore.ts:107-109)
- severity: high
- what happens: After Reset the panel reads `0 of 320 watched`, `0%`, `0m logged`, while `studyAnalytics[today]['AL Physics']` still contains every minute those episodes contributed. The two numbers that are supposed to be the same now disagree permanently, and there is no confirmation, snapshot or undo.
- why: The footer button calls `resetSeries(kind)` — the bare store action — not `applyBoosterChangeWithStudy({ type: 'reset', … })`, so the study-time reconciliation in src/lib/boosterStudy.ts is bypassed entirely. The reducer itself only flips `watched: false` and leaves `minutes` untouched.
- fix: Route the button through `applyBoosterChangeWithStudy({ type: 'reset', series: kind })` so the `watchedMinutes` drop is subtracted (needs finding 2 fixed for it to land on the right day), and add a confirm step or keep the previous `series` in a `lastReset` field for an undo click.
- how to verify: Tick three 45m episodes (total 135m logged), press Reset, then read `useFocusStore.getState().studyAnalytics[getTodayKey()]['AL Physics']` — still 8100 today, while the panel shows 0m.

## 4. Shrinking the series with "fix count" discards watched episodes without reversing their study time
- file: src/components/boosters/BoostersView.tsx:200 (reducer at src/stores/boosterStore.ts:96-98)
- severity: high
- what happens: Watched episodes above the new count are cut out of the array. Their minutes vanish from `st.watchedMinutes` and from the watched count, but the physics total that was logged for them stays. Setting the count below the current number is also destructive with no confirmation and no undo, so "fix count" is a bulk delete of watch history.
- why: `setSeriesCount` is the raw store action, so it never goes through the `applyBoosterChangeWithStudy` delta path; `setCount` truncates with `s.episodes.slice(0, Math.max(0, a.count))` with no regard for `watched` or the analytics ledger.
- fix: Call `applyBoosterChangeWithStudy({ type: 'setCount', series: kind, count: n })` and refuse (or confirm) a shrink that would drop watched episodes, listing how many would be lost.
- how to verify: Tick episode #200 of theory (count 320), then set the count to 150; `boosterStats` reports `watched: 0` but today's `AL Physics` seconds are unchanged. A unit test asserting analytics unchanged after a truncating `setCount` fails today.

## 5. Marking a range rewrites the length of episodes that were already watched, silently changing past logged time
- file: src/stores/boosterStore.ts:75-91
- severity: medium
- what happens: Marking 100–210 as watched sets `minutes: a.minutes` on *every* episode in the span, including ones already watched at their own length. A 60m episode inside the range becomes 30m if you pick 30m, so the "logged" figure and the physics total drop retroactively, and a re-run of the tool with a different preset keeps rewriting them. Custom lengths inside the range are unrecoverable.
- why: `episodes.map((e) => e.num >= a.from && e.num <= a.to ? { ...e, watched: true, minutes: a.minutes } : e)` applies the average length unconditionally instead of only to episodes it is newly marking.
- fix: `e.num >= a.from && e.num <= a.to ? (e.watched ? e : { ...e, watched: true, minutes: a.minutes }) : e`.
- how to verify: `seedEpisodesForTest` gives 30/35/40/45/50/60 repeating; watch ep 1 at 30m, set it to 60m via the length presets, then `markRange` 1–6 at 30m — ep 1 comes back as 30m today, and must stay 60m after the fix.

## 6. The "Watched" pill is actually an untick button with no confirmation
- file: src/components/boosters/BoostersView.tsx:266-281
- severity: medium
- what happens: When the selected episode is watched the button renders as a filled green "Watched" chip (a status, by every visual cue) and clicking it silently un-watches the episode and debits its minutes. A misclick on what looks like a read-only state loses the record, and per finding 2 the debit may not be fully reversible.
- why: The label/colour is driven by `selectedEp.watched`, but the handler is the same `{ type: 'toggle' }` action regardless of direction, and there is no confirm or undo affordance for the negative direction.
- fix: Give the watched state a distinct "Mark as unwatched" control (or a confirm) so the destructive direction is never the default click on a status chip.
- how to verify: Select a watched episode and click the green chip: `st.watched` drops by one and the physics total drops by its length, with no prompt.

## 7. No upper bound on the episode count or on a custom length
- file: src/components/boosters/BoostersView.tsx:200 and src/components/boosters/DurationPicker.tsx:31-34
- severity: medium
- what happens: A typo such as `32000` in the count box is accepted and expands the series to 32,000 episodes — `reduceBoosterAction` materialises them all with `Array.from({ length: a.count - current })` and the persisted blob is written to localStorage, which can hang or blank the grid. Likewise a custom length of `100000` is accepted, and marking that episode watched logs 1,666 hours to `AL Physics`.
- why: `applyCount` only checks `Number.isFinite(n) && n >= 0`; `submitCustom` only checks `Number.isFinite(n) && n > 0`. Neither has a ceiling, unlike `setDailyGoal`, which clamps to 15–840 minutes.
- fix: Clamp the count (e.g. `Math.min(1000, n)`) and the custom length (e.g. 1–300 minutes) at the input handlers, and reject instead of silently truncating.
- how to verify: Type `100000` into the count box, press Enter, and watch the frame stall; typing `100000` into the custom-length box and marking the episode watched adds 6,000,000 seconds to today.

## 8. The other tab's watched counter is read with `getState()` during render, so it goes stale
- file: src/components/boosters/BoostersView.tsx:88-90
- severity: low
- what happens: The two tab badges show "n / total watched". Only the active tab's series is subscribed. When the other series changes — which happens when the Quick Capture overlay emits `booster-action` while this screen is open (src/App.tsx:394-399) — the inactive badge keeps the old numbers until something else re-renders the header.
- why: `const s = useBoosterStore.getState().series.find(...)` is a one-off snapshot taken inside render; zustand re-runs the component only for the `selectSeries(s, tab)` subscription, and `reduceBoosterAction` returns the untouched series object by reference, so the active subscription does not fire either.
- fix: Subscribe both series, e.g. `const counts = useBoosterStore((s) => s.series.map((x) => boosterStats(x).watched))` and read the badge from that.
- how to verify: Keep the Theory tab open, mark a Speed episode from the Quick Capture overlay, and watch the Speed badge keep its old count until you click a tab.

## 9. The range button is enabled for values the submit handler then rounds to a different span
- file: src/components/boosters/BoostersView.tsx:186-190 and 205-212
- severity: low
- what happens: `rangeValid` tests the raw strings, but `markRange` applies `Math.round(...)`. Typing `100.6`–`210.4` enables the button whose label reads "Mark #100.6–#210.4 as watched", yet 101–210 is what actually gets marked. `rangeFrom = "1e2"` is likewise accepted as 100 while the label shows `#1e2`.
- why: Validation compares `Number(rangeFrom)`/`Number(rangeTo)` unrounded against `st.total`, while the handler rounds first — two different values decide "valid" and "what is marked".
- fix: Round once, at the top of both functions (`const f = Math.round(Number(rangeFrom))`), and validate/derive the label from those integers.
- how to verify: Enter `100.6` and `210.4`, mark it, and check that the boundary tiles #101 and #210 are the ones that turn cyan while the button claimed 100–210.

## 10. Three copies of the duration formatter, and one of them prints a different string
- file: src/components/boosters/BoosterGrid.tsx:18-27 (duplicates src/components/boosters/BoostersView.tsx:18-25 and src/components/boosters/DurationPicker.tsx:6-13)
- severity: low
- what happens: A 65-minute episode shows "1h 5m" in the length row of the episode detail panel and "1h5" on its tile, for the same episode on the same screen. Any future formatting change has to be made in three places or the three will drift further.
- why: `BoosterGrid`'s private `durationLabel` returns `` `${h}h${m}` `` with no separator, while `presetLabel` and `DurationPicker`'s `label` return `` `${h}h ${m}m` ``. `formatMinutes` in src/stores/boosterStore.ts already does the canonical job and is used for the "logged" line.
- fix: Delete the three local formatters and use `formatMinutes` from `boosterStore` everywhere.
- how to verify: Add such an episode with the custom length field (65), select it, and compare the tile text with the "Length · now …" line.
