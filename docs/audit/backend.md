## 1. The engine's HTTP API is unauthenticated, CORS-open, and bound to every network interface
- file: engine/server/src/index.ts:164, engine/server/src/index.ts:1533
- severity: critical
- what happens: Every message the engine has ever read, plus the ability to change the AI provider, add a custom endpoint (so all future message text is POSTed elsewhere), add/replace keys and trigger syncs, is available to anything that can reach port 5188 — not just this machine.
- why: `app.use(cors())` with no options emits `Access-Control-Allow-Origin: *`, there is no auth middleware anywhere in index.ts, and `app.listen(port, cb)` is called with no host argument. Node then binds `::` (all interfaces), not 127.0.0.1. Measured: `node -e "require('http').createServer().listen(0,()=>{console.log(JSON.stringify(require('http').createServer().address?.()||''));})"` style check gives `{"address":"::"}` for a hostless listen. So a phone on the same Wi-Fi, another local user, or any web page the student visits (CORS `*` plus the default preflight handler) can `GET /api/messages`, `POST /api/custom-providers` with `{baseUrl:"https://attacker"}` and `POST /api/connections/activate` to redirect every future prompt — which contains the full text of their Telegram posts — to that host.
- fix: `app.listen(port, "127.0.0.1", cb)`, and add a per-launch shared secret: Rust generates a random token, passes it to the child as `CLASSRADAR_TOKEN`, and requires it on every `/api` route (`Authorization: Bearer`), with `cors({ origin: false })` or no CORS middleware at all.
- how to verify: With the engine running, from another device on the LAN: `curl http://<pc-ip>:5188/api/messages?limit=1` returns message rows today. And `curl -i -H "Origin: https://example.com" http://127.0.0.1:5188/api/health` returns `Access-Control-Allow-Origin: *`.

## 2. The engine child process is orphaned: never tracked, never killed, never checked against a live port
- file: src-tauri/src/main.rs:373-387
- severity: high
- what happens: Every press of "Start engine" spawns another `node server-launcher.cjs`. The handle is dropped on the next line, so nothing can stop it when the app exits: the engine keeps running (Telegram client connected, SQLite open in WAL mode) after the window closes. The next launch then dies on `EADDRINUSE` while the UI reports success, because `engineAlive()` is answered by the *old* process on the same fixed port.
- why: `let child = Command::new("node")…spawn()?; … Ok(child.id())` — `Child` is moved into `.id()` and discarded; `main()` has no shutdown hook and no `kill`. `engine_launch` does not check whether the port is already listening before spawning. `launchEngine` (src/lib/engine.ts:305-330) then polls `/api/health` on the fixed port, so a stale engine makes the second launch look like a success. `tools/free-the-port.cjs` exists in the repo purely to kill these leftovers.
- fix: Store the `Child` in managed state (`Mutex<Option<Child>>`), kill it in `RunEvent::ExitRequested`/`Destroyed`, and refuse to spawn if `engine_alive` is already true (or reuse the live engine and report that).
- how to verify: Launch the app, press Start engine twice, close the app, then `Get-Process node` shows a surviving process; `curl http://127.0.0.1:5188/api/health` still answers. Start the app again: the second child exits with `EADDRINUSE` (visible in `data/engine.log`) yet the panel says the engine is running.

## 3. One thrown error during a sync leaves the engine permanently "running" and refuses all later syncs
- file: engine/server/src/pipeline/sync.ts:121-122, engine/server/src/pipeline/sync.ts:251
- severity: high
- what happens: If anything throws after `progress.running = true` — most plausibly `projectAll()`/`rebuildLinks()` at the end of `runAnalysisQueue` hitting `SQLITE_BUSY` (easy with two engine instances, see #2) — `progress.running` and `analysisProgress.running` stay true forever. Every later `/api/sync` returns instantly at the guard, every later `/api/analyze` answers `alreadyRunning`, and the UI shows a sync that never finishes. Only a process restart recovers.
- why: `syncAll` sets the flag at line 122 and clears it at line 251 with no `try/finally` in between; `runAnalysisQueue` (sync.ts:404-430) resets `analyzing` in a `finally` but its post-loop `rebuildLinks()` / `projectAll()` run *after* that block, and `finishAnalysis()` (which sets `analysisProgress.running = false`) is only reached if they succeed.
- fix: Wrap the body of `syncAll` in `try { … } finally { progress.running = false; progress.phase = "idle"; emit(); }`, and put the `rebuildLinks()/projectAll()` calls plus `finishAnalysis()` inside a `finally` in `runAnalysisQueue`.
- how to verify: Hold a write transaction open on `data/classradar.db` from another process, press Sync: the run throws, and afterwards `/api/analysis` reports `running: true` forever and `/api/sync` returns `{ok:true,started:true}` without doing anything.

## 4. "Cross-check / verify" deletes the stored readings and then processes exactly nothing, while reporting success
- file: engine/server/src/index.ts:777, engine/server/src/index.ts:787
- severity: high
- what happens: `POST /api/crosscheck/run` and `POST /api/crosscheck/verify` answer `{ok:true, started:true, queued:N}` and no message is ever read. `verify` additionally deletes the `analysis` rows for the ids it was given first, so the student's existing summaries vanish and nothing replaces them.
- why: Both call `runAnalysisQueue(undefined, 0)`. `runAnalysisQueue` computes `planned = Math.min(limit, pending)` = 0 and then loops `while (processed < limit)` (sync.ts:404) — with `limit === 0` the loop body never executes, so `processed` stays 0 and the run ends immediately. The `limit` body parameter of `/api/crosscheck/run` is read into a local and never passed on. In `/api/crosscheck/verify` the `DELETE FROM analysis WHERE message_id IN (…)` happens before that no-op.
- fix: Use `runAnalysisQueue(undefined, limit ?? 25)` at both call sites (and pass `/api/crosscheck/run`'s `limit` through), or guard `limit <= 0` as `undefined`.
- how to verify: `curl -X POST http://127.0.0.1:5188/api/crosscheck/verify -H "Content-Type: application/json" -d '{"ids":[1]}'` then `curl http://127.0.0.1:5188/api/messages?limit=5` — message 1's `analysis` is now `null` and `/api/analysis` shows `processed: 0`.

## 5. Attachment text extraction reads a different file from the one it downloads, using a database row id where a Telegram message id belongs
- file: engine/server/src/ai/attachment.ts:175-179
- severity: high
- what happens: PDF/DOCX excerpts never reach the prompt. The engine asks Telegram for message number *N* where N is the local `messages.id` rather than the Telegram `msg_id`, and then looks for `<local id>.pdf` while the download (if any) lands on `<telegram id><real extension>`.
- why: `const file = path.join(DATA_DIR, "media", row.username, \`${messageId}.pdf\`)` and `downloadMedia(row.username, messageId)`; but `downloadMedia` (telegram/mtproto.ts:361-378) does `c.getMessages(entity, { ids: [msgId] })` and writes `path.join(dir, \`${msgId}${extFor(m)}\`)`. The SQL above only selects `m.id`, never `m.msg_id`, so the two ids genuinely differ (they diverge as soon as any message is skipped or re-fetched). The file that is finally read therefore usually does not exist, and `readPdfOnDisk` returns null, so the row is cached as "no selectable text, so it is probably a scan".
- fix: Select `m.msg_id` in that query and use it for both the download call and the file name, and read the path `downloadMedia` returns instead of rebuilding it: `const local = await downloadMedia(row.username, row.msg_id); if (local) parse(local)`.
- how to verify: For a message with a PDF, compare `SELECT id, msg_id FROM messages WHERE media_kind='document'` (ids differ), then run one analyse pass and check `SELECT chars, excerpt FROM attachment_text WHERE message_id=?` — 0 and empty for a document that has selectable text, and `data/media/<channel>/` contains files named by `msg_id`.

## 6. The same Telegram message is stored twice after a source switch, duplicating rows, tasks and AI spend
- file: engine/server/src/db/schema.ts:54, engine/server/src/db/store.ts:48
- severity: high
- what happens: Read a channel through the public web preview, then log in to Telegram and read it again: every message appears twice in the app, gets analysed twice (double quota), and tasks are inserted twice with different `message_id`s. `pendingAnalysis` and "understood" counts inflate accordingly.
- why: The identity is `UNIQUE(channel_id, msg_id, source)` and the upsert is `ON CONFLICT(channel_id, msg_id, source)`. `syncAll` picks MTProto when a session exists and the web preview otherwise (pipeline/sync.ts:190-215), so the same post arrives once with `source='webpreview'` and once with `source='mtproto'` and both rows survive. Projects keyed by `message_id` (analysis, tasks via `SELECT id FROM tasks WHERE message_id = ?`) then exist twice.
- fix: Make the identity `UNIQUE(channel_id, msg_id)` (or dedupe on read: `GROUP BY channel_id, msg_id`, keeping the row with the better source), and migrate existing duplicates.
- how to verify: `SELECT channel_id, msg_id, COUNT(*) c FROM messages GROUP BY 1,2 HAVING c > 1` on a database that was read before and after a Telegram login; today it returns rows, and `SELECT COUNT(*) FROM tasks` is roughly double the number of papers actually posted.

## 7. A rejected API key is never taken out of rotation, and still counts as "available"
- file: engine/server/src/ai/keypool.ts:177, engine/server/src/ai/keypool.ts:235-239
- severity: medium
- what happens: A revoked key keeps being picked (one wasted request per message, forever), the pool never reports itself exhausted, and the UI says "provider ready" with a key that can never work.
- why: `report(id,"auth")` sets `status = 'invalid'` but leaves `disabled_until = 0` and `enabled = 1`, while `pick()` filters only on `enabled = 1 AND disabled_until <= ?` and `availableCount()` uses the same predicate; neither looks at `status`. The comment on that UPDATE ("take it out of rotation") describes something the code does not do. The same predicate also makes `completeWithPool`'s escape hatch `if (outcome === "auth" && availableCount(namespace) === 0) break;` unreachable while one invalid key exists.
- fix: Add `AND status != 'invalid'` to both `pick()` and `availableCount()`, or set `disabled_until = 9e15` in the auth branch.
- how to verify: Add a bogus key, press Test (it fails with 401 → `status='invalid'`), then `SELECT status, enabled, disabled_until FROM api_keys` shows `invalid|1|0` and `curl /api/state` still reports `providerReady: true`.

## 8. Request timeouts do not abort the request, so timed-out calls keep running and keep their sockets
- file: engine/server/src/ai/provider.ts:55-70
- severity: medium
- what happens: When a provider hangs, the caller moves on but the HTTP request stays alive until the provider finally answers — minutes, in the documented Gemini case. With `concurrency` workers and `withRetry`, several dead requests accumulate per message, and a hung endpoint leaves an unbounded number of open sockets for the life of the process.
- why: `withTimeout(p, ms, label)` races a `setTimeout` against an already-started `fetch` and simply rejects the outer promise; no `AbortController` is involved (unlike `layaTriage` and `fetchModels`, which do pass a `signal`). The abandoned promise and its socket are never released.
- fix: Give `postJson` an `AbortController`, pass `signal` to `fetch`, and have `withTimeout`/`postJson` call `controller.abort()` on timeout.
- how to verify: Point a custom provider at a server that accepts the connection and never responds (e.g. `nc -l 9999`), press Test with concurrency 3, and watch the established connections pile up in `netstat -ano | findstr 9999` after the 90 s timeout has already been reported.

## 9. Shutting the engine down hangs forever while the app's live stream is connected
- file: engine/server/src/index.ts:1571-1578
- severity: medium
- what happens: `running.close()` never resolves while a UI has `/api/events/stream` open, so `serve.ts`'s `SIGINT`/`SIGTERM` handler never reaches `process.exit(0)` and the launcher's `.finally(() => process.exit(0))` never fires. The engine has to be killed by hand.
- why: `server.close(cb)` only calls back once every connection has ended, and an SSE response is never ended by the server; only `req.on("close")` (client disconnect) clears it. `db.close()` is also never called, so WAL is left unclean.
- fix: In `close()`, after `server.close(...)`, call `server.closeAllConnections()` (Node 18.2+) or write and end each tracked SSE response before closing; then `db.close()`.
- how to verify: With the app open (SSE connected), send SIGINT to the engine process; it stays alive. `tasklist` still shows it a minute later.

## 10. Re-analysing a single message sends the model a prompt with no channel context
- file: engine/server/src/index.ts:489-496
- severity: medium
- what happens: `POST /api/messages/:id/reanalyze` asks the model to read the message as `Channel: undefined`, `Channel type: undefined`, so the prompt loses exactly the two facts (`channelTitle`, `channelKind`) it uses to infer subject and class type.
- why: `analyzeMessage({ ...row, channel: row } as never, get())` passes the flat SQL row as the `Channel`. That row has `channel_title` and `channel_kind` (aliases from the SELECT at index.ts:476-478), not `title`/`kind`, and `buildSystemPrompt` reads `channel.title` and `channel.kind` (ai/engine.ts:376-381). `as never` is what stops the compiler from pointing this out.
- fix: Build the channel explicitly as `sync.ts` does: `channel: { username: row.username, title: row.channel_title, subject: row.subject, accent: row.accent, kind: row.channel_kind }`, and drop the `as never`.
- how to verify: Set `THETODO_DEBUG=1`, re-analyse one message, and read the request body in `data/engine.log`/the provider dashboard: `- Channel: undefined` and `- Channel type: undefined`.

## 11. Sync and analyse endpoints answer "ok" no matter how the background run dies
- file: engine/server/src/index.ts:733, engine/server/src/index.ts:806-811
- severity: medium
- what happens: `POST /api/sync` and `POST /api/analyze` return `{ok:true, started:true}` even when `syncAll`/`runAnalysisQueue` rejects immediately (locked database, failed import, bug). Nothing is recorded anywhere, so the student sees "started", then a progress panel that never moves.
- why: `void syncAll({…}).catch(() => undefined)` and `void runAnalysisQueue(undefined, limit).catch(() => undefined)` — the rejection is discarded rather than written to `progress.errors`/`analysisProgress.problem`.
- fix: `.catch((e) => { progress.errors.push(String(e?.message ?? e)); progress.running = false; progress.phase = "idle"; emit(); })` for sync, and the equivalent assignment to `analysisProgress.problem` + `finishAnalysis(...)` for analysis.
- how to verify: Make `syncAll` throw (e.g. rename `data/classradar.db` mid-run or hold a write lock), press Sync: the HTTP response is `200 {ok:true}`, and `/api/state`'s `progress.errors` is empty.

## 12. A failed cross-check is blamed on a different key than the one that was used
- file: engine/server/src/ai/crosscheck.ts:191-194
- severity: medium
- what happens: When a verification call fails, the error is recorded against whichever key `pick()` hands out next, not the key that was used. That key's `fail_count` grows, its `used_count` is incremented again, and the LRU ordering is skewed; a healthy key can be parked as rate-limited because a different key was throttled.
- why: `readAgain` obtains the key once (`const pooled = pick(id); apiKey = pooled?.key`) and then, in the catch, calls `pick(id)` a second time and reports against `pooled.id` from that second call. `pick()` (keypool.ts:172-186) is not a read — it bumps `used_count`/`last_used_at` and returns the next key in order.
- fix: Keep the id from the first `pick()` in scope and report on that id; never call `pick()` inside the error path.
- how to verify: Add two keys for the verifier, force a failure (bogus key first in order), run one cross-check, and `SELECT id, used_count, fail_count, last_error FROM api_keys` shows the second key credited with the failure and both keys' `used_count` incremented for a single call.

## 13. Automation jobs report success for scripts that failed, and their arguments are never sent
- file: src-tauri/src/main.rs:60-77, src/stores/automationStore.ts:44-58
- severity: medium
- what happens: "Run" on an automation job shows a success toast as soon as the process is created. A script with a syntax error, a missing file, a non-zero exit or a refusal to run all look identical to a successful run. Separately, the `args` and `command` fields the Automation modal collects and displays (`{job.command} {job.args}`) are never passed to Rust at all.
- why: `run_native_script` returns `Ok("Success")` straight from `cmd.spawn()` — it never waits, never reads `status`, and captures no stdout/stderr (the windowed app has no console, so the output goes nowhere). The store calls `invoke('run_native_script', { executor, scriptPath })` only, so the `args` in `AutomationJob` is dead data even though `execute_native_script` (main.rs:38) exists to accept `args: Vec<String>` and is registered but never called.
- fix: Use `cmd.status()` (or `output()`) instead of `spawn()`, return the exit code and the captured stderr, and pass `args` through to `execute_native_script` (splitting on whitespace or storing an array), then surface a non-zero exit as an error.
- how to verify: Add an automation job pointing at a `.bat` containing `exit /b 1`; press Run — the toast says it ran. Add `--flag` in the args box and inspect the spawned command line in Task Manager: the flag is absent.

## 14. Narrowing the reading window prunes the readings but not the classes they produced
- file: engine/server/src/ai/engine.ts:536-543, engine/server/src/index.ts:1092-1105
- severity: medium
- what happens: `PATCH /api/reading-window` deletes the analysis rows for messages outside the window and reports `pruned: N`, but the `events` and `tasks` rows projected from those analyses are left as they are and no projection is re-run. A class announced six weeks ago for next Tuesday therefore stays in Classes and in `schedule.json` — the exact thing the comment on that handler says the prune prevents.
- why: `pruneAnalysisToWindow` only runs `DELETE FROM analysis WHERE message_id IN (SELECT id FROM messages WHERE date < ?)`. `events` has no foreign key to `analysis`, and the handler then reads `readingWindowSummary()` and returns; unlike `/api/stop` and `/api/reproject` it never calls `projectAll()`, which is the only thing that would notice.
- fix: After the prune, also delete the events whose sources are all outside the window (`DELETE FROM events WHERE id NOT IN (SELECT event_id FROM event_sources)` after cascading), then call `projectAll()` and rewrite `schedule.json`.
- how to verify: With an event dated in the future whose source message is 60 days old, `PATCH /api/reading-window {days:7}` returns `pruned:1`, and `GET /api/events` still lists that class while `SELECT COUNT(*) FROM analysis` shows its source is gone.

## 15. The main window may execute arbitrary programs and write any text file, with no CSP
- file: src-tauri/capabilities/default.json:20, src-tauri/capabilities/default.json:26-29, src-tauri/tauri.conf.json:47
- severity: medium
- what happens: The main webview is granted `fs:allow-write-text-file` (no scope) and `shell:allow-execute` for `cmd` and `powershell` with `"args": true` (any arguments), while `app.security.csp` is `null`. Any injected script in that window is therefore arbitrary code execution as the logged-in user plus arbitrary file write — far more than a study planner needs.
- why: `{"name":"powershell","cmd":"powershell","args":true}` places no restriction on arguments, so `powershell -c …` is allowed; `fs:allow-write-text-file` has no `scope` entry, so any path is writable; and with no CSP there is nothing to stop inline/remote script from running in the first place. I found exactly one injection sink in the UI (src/components/notes/NoteEditor.tsx:101, `dangerouslySetInnerHTML` with user-authored note HTML) and no engine-supplied text reaching it, so today this is defence-in-depth rather than a live remote exploit — but the permission surface is still the whole machine.
- fix: Drop the `shell:allow-execute` entries entirely (the Rust commands already provide the narrow path), scope `fs:allow-write-text-file` to `$APPDATA/**`, and set a real CSP (`default-src 'self'; script-src 'self'`) in tauri.conf.json.
- how to verify: `grep -n "csp" src-tauri/tauri.conf.json` shows `null`; from the webview console `await window.__TAURI__.core.invoke('plugin:shell|execute',{program:'cmd',args:['/c','whoami']})` is permitted by the capability set.

## 16. There are two Tauri entry points and the one that never runs holds the database migrations
- file: src-tauri/src/lib.rs:9-15, src-tauri/src/main.rs:631-679
- severity: medium
- what happens: `lib.rs::run()` registers `tauri_plugin_sql` with two migrations against `sqlite:tasks.db`, plus `tauri_plugin_log` and an fs plugin — and is never called. The binary's own `main()` builds a different `tauri::Builder` without any of them. So the migrations never run, the log plugin is never initialised, and any frontend code that eventually uses `@tauri-apps/plugin-sql` (it is a declared dependency at package.json, currently unused) fails at runtime with "plugin sql not found".
- why: Rust compiles `src/lib.rs` as the library crate and `src/main.rs` as the binary; `main.rs` defines `fn main()` itself and never calls `thetodo::run()` (there is no `thetodo_lib::run()` call anywhere in the file). Two independent builder chains, one live and one dead, is exactly the divergence the brief warns about: editing lib.rs changes nothing observable.
- fix: Delete `lib.rs::run()` and its plugins/migrations, or make `main()` call a single shared `run()` and keep one builder.
- how to verify: `grep -n "run()" src-tauri/src/main.rs` returns nothing; add `console.log` inside `lib.rs::run()` and start the app — it never prints.

## 17. Sync reports "inserted" for rows it merely re-upserted
- file: engine/server/src/db/store.ts:59, engine/server/src/db/store.ts:118
- severity: low
- what happens: `progress.inserted` and `sync_log.inserted` report the number of messages *processed*, not the number newly stored, so every incremental sync claims to have inserted the whole 120-message window again.
- why: `inserted++` runs once per row in the transaction regardless of whether the `INSERT … ON CONFLICT DO UPDATE` changed anything; the RETURNING id does not distinguish insert from update.
- fix: Compare `changes`/`last_insert_rowid` per row, or count with `SELECT COUNT(*) FROM messages WHERE channel_id = ?` before and after the transaction.
- how to verify: Press Sync twice with no new posts; `progress.inserted` is 120 both times while `SELECT COUNT(*) FROM messages` does not change.

## 18. `event_end_time` is persisted on every analysis row and then thrown away by both payload mappers
- file: engine/server/src/index.ts:429, engine/server/src/index.ts:708
- severity: low
- what happens: A message whose analysis carries an end time always shows `event_end_time: null` in the Messages list and in `dashboard.recentImportant`, even though the column exists, is written by `saveAnalysis` (ai/engine.ts:196-215) and is part of the shared `Analysis` contract.
- why: `MESSAGE_SELECT` never selects `a.event_end_time`, and both mappers hardcode `event_end_time: null` instead of reading a column. Only the `events` path (`listEvents`) ever returns a real value.
- fix: Add `a.event_end_time AS a_event_end_time` to `MESSAGE_SELECT` and map it in both places.
- how to verify: `SELECT event_end_time FROM analysis WHERE event_end_time IS NOT NULL LIMIT 1` returns a time; the same message via `curl /api/messages?q=…` shows `"event_end_time":null`.

## 19. The engine log is append-only with no rotation or size cap
- file: src-tauri/src/main.rs:366-373
- severity: low
- what happens: `data/engine.log` grows without bound across every launch, sync and MTProto warning. Nothing truncates it; it is opened `.create(true).append(true)` every time.
- why: No size check before opening, and `engine_log_tail` reads the whole file into memory (`read_to_string`) just to show the last 20 non-blank lines — so the cost of showing the error grows with the age of the install.
- fix: Before opening, if the file is larger than ~1 MB, rotate it (`engine.log.1`) or truncate; in `engine_log_tail`, seek to the last 8 KB instead of reading the whole file.
- how to verify: `ls -l data/engine.log`, run a few syncs, compare; the file only ever grows.

## 20. Masking a credential slices a `&str` by byte offset and panics on any multi-byte character
- file: src-tauri/src/main.rs:557-563
- severity: low
- what happens: `engine_credentials` panics (that command aborts, the Settings panel never loads) if `apiId`/`apiHash` in `telegram-credentials.json` contains a non-ASCII character at byte 5 or within the last four bytes — e.g. a student pasting a hash with a stray Sinhala character or a "…".
- why: `format!("{}…{}", &t[..5], &t[t.len() - 4..])` slices by bytes; `str` indexing panics when the offset is not a char boundary. The engine's equivalent (index.ts:70-75) uses `slice` on a JS string, which is code-unit safe.
- fix: Build the mask from chars: `let chars: Vec<char> = t.chars().collect();` then take the first 5 and last 4.
- how to verify: Write `{"apiId":"1234�5","apiHash":"abcdefgh"}`, call the command from the webview: it panics instead of returning the masked value.

## 21. Two unused Rust commands duplicate the live one and interpolate their arguments into a shell string
- file: src-tauri/src/main.rs:12-58
- severity: low
- what happens: `spawn_external_terminal` and `execute_native_script` are registered in the invoke handler but nothing in the app calls them (only `run_native_script` is used, from automationStore). They are near-copies of the live command, so a fix to the live one silently leaves two stale variants behind; `spawn_external_terminal` also builds `cd /d "{path}" && {command}` and hands it to `cmd /c start`, which means a quote or `&` in `path`/`command` is re-parsed as shell syntax.
- why: `format!("cd /d \"{}\" && {}", path, command)` is interpolated into a `cmd.exe` command line; `execute_native_script` differs from `run_native_script` only by taking `args`, and that variant is the one the Automation UI should be using (see #13).
- fix: Delete `spawn_external_terminal`, fold `args` into the single live command, and pass arguments as separate `Command::arg` values rather than into a formatted shell string.
- how to verify: `grep -rn "spawn_external_terminal\|execute_native_script" src/` returns nothing, yet both appear in `generate_handler!` at main.rs:657-659.

## 22. One provider-advice rule can never fire
- file: engine/server/src/ai/advice.ts:80
- severity: low
- what happens: The "This provider needs credit" advice (severity `blocker`) is unreachable; a 402 always produces the earlier "That model is billed on this provider" (`warning`) message instead, including the "insufficient_quota" case that only rule 7 matches.
- why: `advise()` returns the first matching rule, and rule 1's test at advice.ts:16 (`/\b402\b|…|payment required|out of credit/i`) already covers every alternative of rule 7 except `insufficient_quota`, which is therefore the only string that ever reaches it.
- fix: Delete rule 7 and add `insufficient_quota` to rule 1's test (keeping its severity), or reorder so the more specific rule comes first.
- how to verify: `advise("HTTP 402: insufficient credit")` returns headline "That model is billed on this provider"; nothing in the app can produce the "This provider needs credit" text.

## 23. A projection branch reads a column the analysis table does not have
- file: engine/server/src/pipeline/project.ts:137-139
- severity: low
- what happens: The "attach this message's links to the event the analysis produced" step never runs, so a link can only reach an event through the cruder "newest event for this message" pass at the end (`attachLinksToEvents`).
- why: `if (r.event_id)` reads `r.event_id` from `SELECT … a.*` over `analysis`, and the `analysis` table has no `event_id` column (db/schema.ts:60-93), so the value is always `undefined`.
- fix: Delete the dead `if (r.event_id) { … }` block (the trailing `attachLinksToEvents()` already does this job), or add the column to the schema if per-message event ownership is genuinely wanted.
- how to verify: `grep -n "event_id" engine/server/src/db/schema.ts` shows it only on `links` and `event_sources`, never on `analysis`.
