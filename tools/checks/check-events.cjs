/**
 * What the engine has actually understood, day by day.
 *
 * The question this answers is the one that was hard to see from outside: the app
 * showing nothing could mean nothing was read, or that it was read and never
 * published, or that the messages for today are still sitting unread behind older
 * ones. Those look identical on screen and have completely different fixes, so
 * this prints the three separately.
 *
 *   node tools/check-events.cjs
 */

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');

const ROOT = 'D:/PROJECTS/TheToDo/test';
const d = new DatabaseSync(`${ROOT}/data/classradar.db`, { readOnly: true });
const NOW = Math.floor(Date.now() / 1000);
const WEEK = NOW - 7 * 86400;

console.log('=== messages per day, in the 7-day window ===');
const rows = d
  .prepare(
    `SELECT date(date, 'unixepoch') AS day,
            COUNT(*) AS total,
            SUM(CASE WHEN a.message_id IS NOT NULL AND a.provider != 'error' THEN 1 ELSE 0 END) AS read,
            SUM(CASE WHEN a.provider = 'error' THEN 1 ELSE 0 END) AS failed
       FROM messages m
       LEFT JOIN analysis a ON a.message_id = m.id
      WHERE m.date >= ? AND m.date <= ?
      GROUP BY day ORDER BY day`
  )
  .all(WEEK, NOW);
for (const r of rows) {
  console.log(`  ${r.day}  ${String(r.read).padStart(4)} read / ${String(r.total).padStart(4)} total`);
}

console.log('\n=== is the export window covering today? ===');
const exp = JSON.parse(fs.readFileSync('D:/PROJECTS/TheToDo/test/data/schedule.json', 'utf8'));
console.log('  range      ', JSON.stringify(exp.range));
console.log('  events on  ', exp.events.map((e) => e.date).join(', ') || 'none');
console.log('  study notes', exp.boosterPlan.length);

console.log('\n=== what the projection found, by date ===');
for (const r of d
  .prepare(
    `SELECT event_date, status, COUNT(*) n FROM events
      WHERE event_date IS NOT NULL GROUP BY event_date, status ORDER BY event_date`
  )
  .all()) {
  console.log(`  ${r.event_date}  ${r.status.padEnd(10)} ${r.n}`);
}

console.log('\n=== how many messages are read but produced no event at all? ===');
const orphan = d
  .prepare(
    `SELECT COUNT(*) n
       FROM messages m
       JOIN analysis a ON a.message_id = m.id
      WHERE m.date >= ? AND a.kind NOT IN ('event','reaction','noise','error')`
  )
  .get(TODAY);
console.log('  analyses that are not events:', orphan.n);
const kinds = d
  .prepare(
    `SELECT a.kind, COUNT(*) n
       FROM messages m JOIN analysis a ON a.message_id = m.id
      WHERE m.date >= ? GROUP BY a.kind ORDER BY n DESC`
  )
  .all(TODAY);
for (const k of kinds) console.log(`  ${String(k.kind).padEnd(14)} ${k.n}`);
d.close();
