/**
 * Narrowing the reading window must free what was read outside it, and must not
 * touch the calendar.
 *
 * This runs the real `pruneAnalysisToWindow` against a throwaway database, because
 * the interesting part is the SQL: whether a cross-check verdict on an analysis
 * that no longer exists really is removed, and whether an event whose announcing
 * message fell out of the window survives. An event is a fact about a calendar,
 * not about the reading window — a class next Tuesday announced three weeks ago is
 * still next Tuesday — so deleting it would be a data loss disguised as tidy-up.
 *
 *   node tools/checks/check-prune.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-check-'));
process.env.CLASSRADAR_DATA_DIR = dir;

const now = Math.floor(Date.now() / 1000);
const DAY = 86_400;

// Bundle the two functions from source: the engine's TypeScript uses the
// .js-for-.ts import convention, which Node's type stripping will not rewrite.
const { build } = await import('esbuild');
const bundled = path.join(dir, 'prune.mjs');
await build({
  entryPoints: [path.resolve('engine/server/src/testing/prune-entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['node:*', 'better-sqlite3', 'fastify', 'undici'],
  outfile: bundled,
  logLevel: 'silent',
});
const { db, pruneAnalysisToWindow } = await import(pathToFileURL(bundled).href);

db.prepare(
  `INSERT INTO channels (id, username, title, subject, accent, enabled, created_at)
   VALUES (1, 'ch', 'Channel', 'Physics', '#0ff', 1, ?)`,
).run(now);

function message(id, dayOffset) {
  db.prepare(
    `INSERT INTO messages (id, channel_id, msg_id, date, text, raw_text, has_media, source, created_at)
     VALUES (?, 1, ?, ?, 'text', 'text', 0, 'mtproto', ?)`,
  ).run(id, 9000 + id, now + dayOffset * DAY, now);
  db.prepare(
    `INSERT INTO analysis (message_id, provider, model, kind, analyzed_at)
     VALUES (?, 'gemini', 'flash', 'class', ?)`,
  ).run(id, now);
  db.prepare(
    `INSERT INTO crosscheck (message_id, primary_provider, primary_model, primary_json,
                             verifier_provider, verifier_model, verifier_json, agreed, created_at)
     VALUES (?, 'gemini', 'flash', '{}', 'gemini', 'flash', '{}', 1, ?)`,
  ).run(id, now);
}

function event(id, messageId) {
  db.prepare(
    `INSERT INTO events (id, subject, class_type, title, event_date, created_at, updated_at)
     VALUES (?, 'Physics', 'class', 'Revision', '2099-01-05', ?, ?)`,
  ).run(id, now, now);
  db.prepare(`INSERT INTO event_sources (event_id, message_id) VALUES (?, ?)`).run(id, messageId);
}

message(1, -1); // inside the window
message(2, -40); // well outside it
event(1, 1);
event(2, 2);

const removed = pruneAnalysisToWindow();

const checks = [];
const check = (name, pass, detail) => checks.push({ name, pass, detail });

check(
  'the out-of-window analysis is gone',
  db.prepare('SELECT COUNT(*) AS n FROM analysis WHERE message_id = 2').get().n === 0,
);
check(
  'the in-window analysis is untouched',
  db.prepare('SELECT COUNT(*) AS n FROM analysis WHERE message_id = 1').get().n === 1,
);
check(
  'its cross-check verdict went with it',
  db.prepare('SELECT COUNT(*) AS n FROM crosscheck WHERE message_id = 2').get().n === 0,
);
check(
  'the in-window verdict is untouched',
  db.prepare('SELECT COUNT(*) AS n FROM crosscheck WHERE message_id = 1').get().n === 1,
);
check(
  'the event announced outside the window survives',
  db.prepare('SELECT COUNT(*) AS n FROM events WHERE id = 2').get().n === 1,
);
check('the messages themselves are kept', db.prepare('SELECT COUNT(*) AS n FROM messages').get().n === 2);
check('it reports what it removed', removed === 1, `removed=${removed}`);

db.close();
fs.rmSync(dir, { recursive: true, force: true });

let failed = 0;
for (const c of checks) {
  if (!c.pass) failed++;
  console.log(`  ${c.pass ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
}
console.log(
  failed === 0
    ? '\n  the reading window narrows without touching the calendar\n'
    : `\n  ${failed} of ${checks.length} failed\n`,
);
process.exit(failed === 0 ? 0 : 1);
