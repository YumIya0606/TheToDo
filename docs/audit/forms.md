## 1. Auto-backup overwrites the manual export with a partial snapshot that can no longer be restored
- file: src/components/common/AutoBackup.tsx:24-28
- severity: critical
- what happens: Every time the app closes, the auto-backup writes `{tasks, notes, diaryEntries, exportDate, isAutoBackup}` to the **same file** the student chose for their last manual export. The real backup — planner, boosters, focus analytics, tags, settings, automation, engine config, plus the `version` marker — is destroyed, and the resulting file is refused by the restore path, so the only safety net the app advertises is gone the first time the app is closed after an export.
- why: `saveBackupToDisk` stores the export path in `localStorage['thetodo-backup-path']` (src/lib/backup.ts:248) and `AutoBackup` reads that same key (line 24) and writes over it with a hand-rolled 4-field object. `pickAndRestore` then rejects it at src/lib/backup.ts:335 (`!('version' in parsed)`), and `restoreBackupData` would only ever see tasks/notes/diary even if it accepted it.
- fix: Write the auto-backup to a distinct file (`<exportPath>.autosave.json` or `thetodo-autosave.json`) and produce it with `collectBackupData()` so it carries `version` and every store, or delete the auto-backup entirely.
- how to verify: Settings → Export backup → choose `t.json`; close the app; `node -e "const j=require('/path/t.json'); console.log(Object.keys(j))"` prints only `tasks,notes,diaryEntries,exportDate,isAutoBackup`, and Settings → Restore on that file fails with "has no version marker".

## 2. Auto-backup is fired from `beforeunload` as an async write, so it usually does not finish — and it ignores the auto-backup setting entirely
- file: src/components/common/AutoBackup.tsx:20-38
- severity: high
- what happens: `handleBeforeUnload` is `async` and awaits `fsPlugin.writeTextFile`; the webview is torn down as soon as the handler returns, so the IPC write is dropped mid-flight while `console.log('Auto-backup saved')` (line 31) is only ever reached when the window survives. Also, `isAutoBackupEnabled` / `autoBackupPath` from `settingsStore` are never read here and `setAutoBackupPath` has no caller anywhere in `src/` (grep: only its definition at src/stores/settingsStore.ts:90 and the partialize at :106), so the Settings toggle and path are dead controls and auto-backup is on/off purely by whether a manual export ever wrote `thetodo-backup-path`.
- why: `beforeunload` cannot await a promise; Tauri destroys the webview at window close rather than waiting. And the component's data source is `localStorage`, not the settings store, so the two never meet.
- fix: Stop writing at unload. Write on a debounced store subscription (e.g. 30 s idle) or on `getCurrentWindow().onCloseRequested`, gated on `useSettingsStore(s => s.isAutoBackupEnabled)` and using `s.autoBackupPath`, and surface the failure instead of only `console.error`.
- how to verify: Set auto-backup to on in Settings with a path, add a task, close the app — the file's `exportDate` stays old (or the file does not exist). Then toggle auto-backup off and repeat: the behaviour is identical, which proves the toggle is unread.

## 3. The tag input in Create New loses focus after every single character
- file: src/components/common/GlobalAddModal.tsx:144-171
- severity: high
- what happens: Clicking "Add a tag and press Enter…" in the Task or Note tab and typing gives you exactly one character per click; the second keystroke goes nowhere because the input is unmounted, and the caret/focus is on `body`. Typing a normal tag like `revision` takes eight clicks.
- why: `TagEditor` is declared *inside* the `GlobalAddModal` render body, so its identity changes on every render. React compares element types by identity, sees a new component type, and unmounts + remounts the subtree; the controlled `value` survives in parent state but the input DOM node (and its focus) does not.
- fix: Hoist `TagEditor` to module scope and pass `label/tags/input/onInputChange/onAdd/onRemove` as props (they already are props), so its type is stable across renders.
- how to verify: Open the Create New modal (Ctrl+K → Create Task), click the Tags field, type `revision` — only `r` appears and the caret is gone. After the fix the whole word types.

## 4. Quick Capture reports "Captured" and destroys the text even when the item never reached the store
- file: src/components/common/QuickCaptureOverlay.tsx:126-140
- severity: high
- what happens: If `emit('quick-capture', payload)` rejects (Tauri event bridge unavailable, main window gone), the catch only logs to the console; execution continues to `setTitle('')`, `setContent('')`, `setJustSaved(true)` and then `hideWindow()`. The overlay shows the tick and "Captured", the window disappears, and the note/task the student typed is gone — nothing listens for the event that failed, so nothing was ever saved.
- why: Success is inferred from "the promise did not throw" and even the throw is ignored; there is no acknowledgement from the window that owns persistence (src/App.tsx:349 is the only listener and sends no reply).
- fix: Move `setTitle/setContent/setJustSaved/hideWindow` into the `try` after the emit and `return` from the `catch` with an error state (keep the text, show "Not saved — retry"). Better: have the main window emit `quick-capture-ack` and only clear on that.
- how to verify: In the running app temporarily rename the event name in `emit` (or test outside Tauri); capture a note — the overlay still shows "Captured" and closes, while no note appears in the Notes view.

## 5. Editing a task loses everything typed if the task object changes underneath (the 60 s reminder watcher does exactly that)
- file: src/components/todo/TaskModal.tsx:55-71
- severity: high
- what happens: Open an existing task, type a new title/description, and if `markTaskNotified` or `syncClassWork` replaces that task record while the modal is open, every field snaps back to the stored values — the in-progress edit is silently discarded with no message. The reminder watcher in src/App.tsx:99 calls `markTaskNotified` from a 60 s interval, so this happens on its own while the student is typing.
- why: `const editingTask = editingTaskId ? getTaskById(editingTaskId) : null` (line 55) is recomputed on every store update and returns a **new object identity** each time the record is replaced; the effect's dep array is `[editingTask, isTaskModalOpen]` (line 71), so any unrelated store write to that task re-runs the effect and overwrites local form state.
- fix: Key the effect on the id and the open flag only (`[editingTaskId, isTaskModalOpen]`) and read the task with `useTaskStore.getState().getTaskById(...)` inside it, so the form is seeded once per open.
- how to verify: Open a scheduled task due within 90 minutes of now, edit its title, wait for the toast "⏰ Task Reminder" — the field reverts to the old title. A unit test rendering TaskModal and calling `markTaskNotified(id)` mid-edit fails today.

## 6. Command palette stacks on top of open modals and can silently wipe an in-progress task edit
- file: src/components/common/CommandPalette.tsx:11-22,42-52
- severity: high
- what happens: Ctrl+K is bound on `document` with no check of what else is open, and the palette sits at `z-[60]` — above `UnifiedModal`'s `z-50` (UnifiedModal.tsx:71) and below `GlobalAddModal`'s `z-[70]` (GlobalAddModal.tsx:179). Two defects follow: (a) with an edit open in TaskModal, Ctrl+K → "Create Task" calls `openTaskModal()` with no id, which sets `editingTaskId: null` and makes TaskModal's effect call `resetForm()` — the typed edit is gone for good; (b) with the Create New modal open, the palette mounts *behind* it but still `autoFocus`es its own input, so further keystrokes go into an invisible box and the visible form stops responding.
- why: The shortcut handler knows nothing about modal state; the palette's open state is local (`useState`) rather than in `uiStore` next to the other modals, so no code path can enforce exclusivity, and the z-indices are three independent magic numbers.
- fix: Put palette open state in `uiStore` and make `openTaskModal`/`openUniversalModal`/`openCommandPalette` close the others; guard the Ctrl+K handler with `if (useUIStore.getState().isUniversalModalOpen) return`.
- how to verify: Open a task to edit, type a new title, press Ctrl+K, click "Create Task" — the modal is now "Create New Task" with empty fields and the edit is unrecoverable. With the Create New modal open, press Ctrl+K and type: nothing appears in the focused form field.

## 7. The command palette's search box filters nothing and does nothing on Enter
- file: src/components/common/CommandPalette.tsx:42-44
- severity: medium
- what happens: The field says "Type a command or search..." but it is an uncontrolled input with no `value`, no `onChange` and no key handler; typing produces no filtering, no highlight, no match, and Enter does not run the first result. A student who types "diary" and presses Enter gets no response at all — the command list stays a fixed five buttons.
- why: There is no query state and no list derived from it; the commands are hard-coded buttons below the input.
- fix: Add `const [query, setQuery] = useState('')`, filter a single `COMMANDS` array (label/icon/run) on it, and handle Enter to run the first match — or change the placeholder to "Choose a command" so the input is not a promise it cannot keep.
- how to verify: Run `node tools/probe-ui.cjs`-style browser probe (or the app), press Ctrl+K, type `note` — the visible list is unchanged, and Enter closes nothing.

## 8. Restore overwrites every store with no confirmation and no export of the current data first
- file: src/lib/backup.ts:316-348 (called from src/components/settings/SettingsView.tsx:454-471)
- severity: medium
- what happens: Choosing a backup file immediately rewrites all nine `thetodo-*` localStorage keys and reloads 400 ms later. Nothing asks "this replaces your current tasks/notes/planner", and the current data is not exported first, so a wrong pick (an old export, or a file from another machine) is unrecoverable once the reload lands.
- why: `pickAndRestore` goes straight from `dialog.open` → `readTextFile` → `restoreBackupData` (line 338) → `window.location.reload()` (line 347). The only user-facing guard is a file-picker filter for `.json`.
- fix: Before writing, call `collectBackupData()` and save it beside the chosen file (or into `localStorage['thetodo-pre-restore']`), and require an explicit confirm (`await ask('Replace all current data?', { kind: 'warning' })`) before `restoreBackupData`.
- how to verify: Settings → Restore, pick any old backup: tasks vanish and the page reloads, with no dialog shown at any point.

## 9. A restore that fails on one store is silently skipped and reported as a success
- file: src/lib/backup.ts:143-156
- severity: medium
- what happens: If `localStorage.setItem` throws for a section (quota — 460 booster episodes plus focus analytics is the realistic case — or storage blocked), that section is dropped and the loop continues. `pickAndRestore` reports "Restored N sections" from `restored.length`, starts the reload anyway, and the student ends up with a half-restored app (new tasks, old boosters/planner) with no indication anything was skipped.
- why: `catch { /* storage full/blocked — skip this section */ }` (line 153) discards the failure; the caller only sees the list of keys that happened to succeed and has no way to distinguish "not in the backup" (deliberate, see the test "does not blank a store the backup did not contain") from "write failed".
- fix: Collect failures into a second array and return `{ restored, failed }`; in `pickAndRestore`, refuse to reload and throw when `failed.length > 0`, naming the sections.
- how to verify: Fill the origin's quota (or stub `localStorage.setItem` to throw for `thetodo-boosters-v2` in a test) and run `restoreBackupData(saved)` — it returns a shorter list with no error, and `restoreBackupData` reports nothing to the caller.

## 10. A tag typed but not yet confirmed is thrown away when the Create button is pressed
- file: src/components/common/GlobalAddModal.tsx:112-120,296-302
- severity: medium
- what happens: Type `revision` in the Note (or Task) tag field, then click "Create Note" instead of pressing Enter: the note is created without the tag, the tag text is discarded and the modal closes. There is no hint that the tag needed confirming, so the item silently loses the label the student just typed.
- why: `handleSubmitNote`/`handleSubmitTask` read `taskTags`/`noteTags` only, and the pending `noteTagInput`/`taskTagInput` strings are never folded in; `addTag` is only reachable via Enter or the + button.
- fix: At the top of each submit handler, commit the pending input: `const finalTags = taskTagInput.trim() ? [...taskTags, normaliseTag(taskTagInput)] : taskTags;` (deduped), and use `finalTags` in the payload.
- how to verify: Create New → Note, title "t", tag field `revision` (do not press Enter), click Create Note — the new note's tag chip list is empty.

## 11. Clearing the study pointer in Quick Capture is persisted nowhere, so the main window keeps it
- file: src/components/common/QuickCaptureOverlay.tsx:528-533
- severity: medium
- what happens: The overlay's Study Pointer banner has a clear (X) action. It nulls the overlay's local `pointer` and emits `booster-pointer` with `null` — but no window listens for that event (grep of `src/`: the only `listen` for `booster-pointer` is the overlay itself, line 416; `src/App.tsx` handles only `booster-action` and `quick-capture`). The banner is cleared for a moment and comes straight back the next time the overlay regains focus, because the resync at line 419-422 reloads the pointer from the store. The main app's Boosters view never clears it either.
- why: The pointer is written to `boosterStore` by the main window (`src/lib/useSchedule.ts:45` emits it outward), so clearing it needs a request in the opposite direction; the overlay emits on a channel with no receiver and calls that "done".
- fix: Send a real action instead — `emit('booster-action', { type: 'clearPointer' })` handled in App's existing `booster-action` listener (which persists and echoes `booster-pointer` back), or add a `booster-pointer-clear` listener beside `booster-action` that calls `setPointer(null)` on the store.
- how to verify: In the app, import a schedule so a pointer exists, open Quick Capture → Boosters, click the banner's ×, then look at the Boosters screen — the pointer is still shown; re-focus the overlay and the banner is back.

## 12. UnifiedModal's "focus the first input" is dead code, so the modal opens with nothing focused
- file: src/components/common/UnifiedModal.tsx:27-33
- severity: low
- what happens: The modal is documented to focus its first field on open, but nothing is ever focused: `firstInputRef` is created and null-checked but never attached to any element (grep of `src/` finds it only at lines 27, 30, 31 — the `<div className="first-input-marker">` at line 92 has no ref). The student has to click before typing, and Ctrl+Enter from the keyboard is the only shortcut.
- why: `if (isOpen && firstInputRef.current)` is always false because `ref={firstInputRef}` was never added to the children (and could not be, since `children` is arbitrary JSX).
- fix: Replace the ref with a DOM query in the effect: `setTimeout(() => modalRef.current?.querySelector<HTMLElement>('input, textarea, select')?.focus(), 100)`, and delete the unused `firstInputRef` and the `first-input-marker` wrapper.
- how to verify: Open Create Task / Edit Task — `document.activeElement.tagName` is `BODY` (probe with `node tools/dom.cjs`); after the fix it is the title `INPUT`.

Findings left out: 5 (all low) — the commonest of them: whitespace-only titles pass the `required` attribute and then `handleSubmit` returns with no message (src/components/todo/TaskModal.tsx:102, src/components/common/GlobalAddModal.tsx:96/114/126), and `saveRename` in src/components/tags/TagsView.tsx:120-160 re-runs on blur after Enter already saved it. `src/components/tags/TagsView.tsx` and the remaining storage keys (`thetodo-tag-storage` etc.) otherwise check out: every key in `lib/backup.ts` STORAGE_KEYS matches the `persist({ name })` of its store, and `recolour` replaces the `tags` array so the swatch read at TagsView.tsx:167 does re-render.
