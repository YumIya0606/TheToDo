/**
 * One message, one row.
 *
 * A message used to be identified by its channel, its Telegram id and the route it
 * arrived on — the Telegram account or the public preview. Which route answers is
 * not stable: it depends on whether a session is configured and whether the preview
 * is open. So the same announcement could be stored twice, read twice by the model,
 * and drawn twice into the task list and the calendar.
 *
 * This stores the same Telegram id once through each route and checks that the
 * second write is the same row, with the route recorded as the latest one.
 *
 *   node tools/checks/check-dedupe.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dedupe-check-'));
process.env.CLASSRADAR_DATA_DIR = dir;

const { build } = await import('esbuild');
const bundled = path.join(dir, 'store.mjs');
await build({
  entryPoints: [path.resolve('engine/server/src/testing/store-entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['node:*', 'better-sqlite3', 'fastify', 'undici'],
  outfile: bundled,
  logLevel: 'silent',
});
const { db, storeMessages } = await import(pathToFileURL(bundled).href);

const now = Math.floor(Date.now() / 1000);
db.prepare(
  `INSERT INTO channels (id, username, title, subject, accent, enabled, created_at)
   VALUES (1, 'ch', 'Channel', 'Physics', '#0ff', 1, ?)`,
).run(now);

const message = {
  msgId: 777,
  date: now,
  editDate: null,
  text: 'Physics paper on Thursday',
  hasMedia: false,
  mediaKind: null,
  mediaName: null,
  mediaMime: null,
  mediaSize: null,
  isForwarded: false,
  forwardFrom: null,
  views: 12,
  hasReply: false,
  replyToId: null,
  groupedId: null,
  links: [],
  isPost: true,
  postAuthor: 'Teacher',
};

storeMessages(1, 'mtproto', [message]);
storeMessages(1, 'webpreview', [message]);

const rows = db.prepare('SELECT id, msg_id, source FROM messages WHERE msg_id = 777').all();
const checks = [
  ['the same message is stored once', rows.length === 1, `rows=${rows.length}`],
  ['the latest route is recorded', rows[0]?.source === 'webpreview', `source=${rows[0]?.source}`],
];

db.close();
fs.rmSync(dir, { recursive: true, force: true });

let failed = 0;
for (const [name, pass, detail] of checks) {
  if (!pass) failed++;
  console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}
console.log(
  failed === 0
    ? '\n  a post that arrives twice is still one post\n'
    : `\n  ${failed} of ${checks.length} failed\n`
);
process.exit(failed === 0 ? 0 : 1);
