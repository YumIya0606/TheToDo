/**
 * Re-reading a message must be able to change what the engine decided about it.
 *
 * `is_post` and `post_author` were added after the first messages had been stored,
 * and every one of them defaulted to "a post". "Refresh groups" exists to fix that:
 * re-read the groups, then delete what turns out to be chat. It could never work,
 * because the upsert only ever updated the text, the edit date and the view count —
 * so a re-read could not touch the column the whole operation depends on.
 *
 * This runs the real `storeMessages` twice over the same message and checks that the
 * second write is the one that counts.
 *
 *   node tools/checks/check-store.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-check-'));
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

const base = {
  msgId: 4242,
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
  views: 10,
  hasReply: false,
  replyToId: null,
  groupedId: null,
  links: [],
}
const read = () => {
  const rows = db.prepare('SELECT id, msg_id, source, is_post, post_author, text FROM messages WHERE msg_id = 4242').all();
  return { ...(rows[0] || {}), count: rows.length };
};

// Stored as a post, the way a pre-migration row looked.
storeMessages(1, 'mtproto', [{ ...base, isPost: true, postAuthor: 'Teacher' }]);
const first = read();

// Re-read: the same message, now clearly written by a student.
storeMessages(1, 'mtproto', [{ ...base, text: 'thanks sir', isPost: false, postAuthor: 'Student' }]);
const second = read();

const checks = [
  ['exactly one row exists after both writes', second.count === 1, `rows=${second.count}`],
  ['the first read stored it as a post', first.is_post === 1, `is_post=${first.is_post}`],
  ['the re-read can clear the flag', second.is_post === 0, `is_post=${second.is_post}`],
  ['the author follows the re-read', second.post_author === 'Student', `author=${second.post_author}`],
  // The text is deliberately left alone: the flag is a heuristic, and a wrong flag
  // must not be able to rewrite the words of an announcement that was fine.
  ['the stored text is left as it was', second.text === 'Physics paper on Thursday', second.text],
];

db.close();
fs.rmSync(dir, { recursive: true, force: true });

let failed = 0;
for (const [name, pass, detail] of checks) {
  if (!pass) failed++;
  console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${name}${detail !== undefined ? ` (${detail})` : ''}`);
}
console.log(
  failed === 0
    ? '\n  a re-read can correct what the first read got wrong\n'
    : `\n  ${failed} of ${checks.length} failed\n`
);
process.exit(failed === 0 ? 0 : 1);
