/**
 * A live end-to-end check of the pipeline, against the real channels.
 *
 * Every claim about the engine being "working" has to be checked against the real
 * thing, because the failures that mattered were all invisible to a typecheck and
 * a test suite. This drives the same endpoints the app drives and prints what came
 * back.
 *
 *   node tools/check-pipeline-live.cjs [channelUsername]
 */

const PORT = process.env.PORT || '5188';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  const res = await fetch(BASE + path);
  return res.json();
}
async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return res.json();
}
async function patch(path, body) {
  const res = await fetch(BASE + path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return res.json();
}
const line = (s) => console.log(s);
const head = (s) => console.log(`\n=== ${s} ===`);

async function main() {
  const only = process.argv[2];

  head('is it up');
  try {
    line(`  ${JSON.stringify(await get('/api/health'))}`);
  } catch (e) {
    console.error(`  not answering: ${e.message}`);
    process.exit(2);
  }

  head('before');
  const before = await get('/api/state');
  line(`  window      ${before.readingWindow.days} days · ${before.readingWindow.inWindow} in it`);
  line(`  to read     ${before.readingWindow.pending}`);
  line(`  understood  ${before.aiStats.aiOk}  failed ${before.aiStats.aiFailed}`);
  line(`  export      ${JSON.stringify(before.counts ?? {})} `);

  head('fetch messages');
  const started = await post('/api/sync', only ? { only, analyze: false } : { analyze: false });
  line(`  ${JSON.stringify(started)}`);

  // The fetch is in the background, so wait for it rather than assuming.
  let state = null;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    state = await get('/api/state');
    if (!state.progress.running) break;
    process.stdout.write(
      `\r  fetching ${state.progress.channel ?? ''} ${state.progress.fetched} fetched / ${state.progress.inserted} new   `
    );
  }
  line('');
  line(`  fetched  ${state.progress.fetched}   new ${state.progress.inserted}`);
  for (const n of state.progress.notes ?? []) line(`  note: ${n}`);
  for (const e of state.progress.errors ?? []) line(`  ERROR: ${e}`);

  head('read messages (this is the slow part)');
  const analysis = await get('/api/analysis');
  if (!analysis.running) {
    await post('/api/analyze', {});
  }
  let last = -1;
  for (let i = 0; i < 60 * 60; i++) {
    await sleep(2000);
    const a = await get('/api/analysis');
    if (a.processed !== last) {
      last = a.processed;
      process.stdout.write(
        `\r  ${a.processed}/${a.total} · ${a.ok} read · ${a.remaining} left · ${a.perMinute}/min${a.problem ? ` · ${a.problem}` : ''}   `
      );
    }
    if (!a.running) {
      line('');
      break;
    }
  }
  const done = await get('/api/analysis');
  line(`  finished: ${done.processed} processed, ${done.ok} read, ${done.failed} failed`);
  if (done.problem) line(`  ${done.problem}`);

  head('what the app can now read');
  const exp = await get('/api/export?days=21');
  line(`  events       ${exp.events.length}`);
  line(`  study notes  ${exp.boosterPlan.length}`);
  line(`  counts       ${JSON.stringify(exp.counts)}`);
  line('');
  line('  the classes:');
  for (const e of exp.events) {
    line(`    ${e.date}  ${e.title}  [${e.status}]  ${e.startTime ?? ''}-${e.endTime ?? ''}`);
  }
  line('  the study plan:');
  for (const b of exp.boosterPlan) {
    line(`    ${b.tute} · EP ${b.boosterEpisode ?? '—'} · Q${b.questionCount ?? 0}`);
  }

  head('after');
  const after = await get('/api/state');
  line(`  to read     ${after.readingWindow.pending}`);
  line(`  understood  ${after.aiStats.aiOk}  failed ${after.aiStats.aiFailed}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
