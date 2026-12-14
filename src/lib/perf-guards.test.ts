import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Performance guards.
 *
 * Almost every "this is slow" or "my machine gets hot" report in this project has
 * turned out to be one of a small number of specific, findable causes, and every one
 * of them was invisible to a clean typecheck. So they are pinned here as text
 * assertions against the source.
 *
 * That is a blunt instrument — it catches the pattern, not the runtime cost — and
 * it is worth being clear about why it is here anyway: these are all *structural*
 * mistakes. A `requestAnimationFrame` loop that never stops, or a screen holding
 * the entire store, is a bug the moment it is written, regardless of how fast the
 * machine is today.
 */

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * Screens that are mounted on every view, where a whole-store subscription is paid
 * for constantly rather than only while a modal happens to be open.
 */
const ALWAYS_MOUNTED =
  /App\.tsx$|Sidebar\.tsx$|BoostersView\.tsx$|PlannerView\.tsx$|ClassesView\.tsx$|ListView\.tsx$|TagsView\.tsx$|ChannelsPanel\.tsx$/;

/**
 * Components allowed to hold a whole store, each with why it costs nothing.
 *
 * Listed with a reason rather than quietly allowed, so adding a new one is a
 * deliberate, visible choice — and a stale entry is itself a test failure, because
 * an allowlist that excuses files which no longer exist stops meaning anything.
 */
const ALLOWED_WHOLE_STORE: Record<string, string> = {
  GlobalAddModal: 'writes to four stores at once, and is only mounted while open',
  TaskModal: 'edits one record; subscriptions are already narrow',
  NoteModal: 'edits one record; subscriptions are already narrow',
  DiaryModal: 'edits one record; subscriptions are already narrow',
  AutomationModal: 'lists the whole job collection, and is only mounted while open',
  AutomationView: 'renders every automation job',
  CommandPalette: 'only mounted while open',
  NotificationModal: 'only mounted while open',
  NoteEditor: 'renders the whole tree of the note being edited',
  NoteTree: 'renders the whole note tree',
  NotesView: 'renders every note',
  DiaryView: 'renders every entry',
  KanbanView: 'renders every task in every column',
  MatrixView: 'renders every task',
  DashboardView: 'renders every task and every note',
  ImportExportView: 'reads every store to build the backup',
  AutoBackup: 'reads every store on exit, once',
  PlannerOnboarding: 'reads the whole planner to compare against the seed timetable',
};

describe('animation only runs while it is animating', () => {
  const app = read('src/App.tsx');

  /**
   * The one that mattered: a rAF loop that reschedules itself unconditionally runs
   * at 60fps for the whole life of the app, on every view, whether or not anything
   * is moving. It was the permanent tax behind "my PC gets hot".
   */
  it('the fluid drain loop stops once it has settled', () => {
    const loop = app.slice(app.indexOf('const tickFrame'));
    const body = loop.slice(0, loop.indexOf('}, [fluidProgressPct'));
    // Every branch of the tick must be able to return without rescheduling.
    const returns = (body.match(/return;/g) ?? []).length;
    expect(returns).toBeGreaterThanOrEqual(3);
  });

  it('the drain loop is not mounted outside focus mode', () => {
    const loop = app.slice(app.indexOf('const tickFrame') - 900);
    expect(loop).toMatch(/isSilentMode\s*&&/);
  });

  /**
   * A reminder must not be missable.
   *
   * It compared the due time to the clock down to the minute, and the poll runs
   * once a minute — so it only fired if the poll landed inside the right minute.
   * Suspend the laptop and a task due at 19:00 is never mentioned at all, because
   * the moment has passed and nothing looks back. Asking "is it overdue and still
   * unsaid" within a window cannot miss.
   */
  it('a due reminder cannot be missed by the poll drifting', () => {
    const at = app.indexOf('const checkDueTasks');
    expect(at).toBeGreaterThan(-1);
    const body = app.slice(at, at + 2600);
    // No exact-match against the current clock reading.
    expect(body).not.toMatch(/dueTime === currentTime/);
    expect(body).not.toMatch(/reminder\.time !== currentTime/);
    // A grace window, and a guard so it cannot fire before it is due.
    expect(body).toMatch(/GRACE_MINUTES/);
    expect(body).toMatch(/late < 0 \|\| late > GRACE_MINUTES/);
  });

  it('notifications go through the wrapper that survives a browser', () => {
    // Calling the plugin directly throws outside Tauri, which is how a reminder
    // took the whole interval down during development.
    const at = app.indexOf('const checkDueTasks');
    const body = app.slice(at, at + 2600);
    expect(body).not.toContain('sendNotification');
    expect(body).toContain('notify(');
  });

  it('no screen holds a whole store with no selector', () => {
    /**
     * A bare `useTaskStore()` returns the entire store, so one edit re-renders every
     * card and every tile. This caught a whole-screen re-render on every booster tap
     * and on every minute of study time.
     */
    /**
     * Scoped to the surfaces that are **always mounted**, because that is where the
     * cost is. A modal holding its own record, or a list rendering a whole
     * collection, has no way to select a slice and pays nothing while it is closed.
     * The shared allowlist carries the reason for each of those.
     */
    const offenders: string[] = [];
    const unknown: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) {
          // Comments are stripped: several explain this very rule by name.
          const code = fs
            .readFileSync(full, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
          const hits = [...code.matchAll(/use[A-Z]\w*Store\(\)/g)];
          if (hits.length === 0) continue;

          const rel = path.relative(ROOT, full).replace(/\\/g, '/');
          // The allowlist is keyed by component name, not filename.
          const name = entry.name.replace(/\.tsx?$/, '');
          if (!ALWAYS_MOUNTED.test(rel)) {
            if (!(name in ALLOWED_WHOLE_STORE)) {
              unknown.push(`  ${rel} — add it to the allowlist with a reason, or narrow it`);
            }
            continue;
          }
          for (const m of hits) {
            const line = code.slice(0, m.index).split('\n').length;
            offenders.push(`${rel}:${line} ${m[0]}`);
          }
        }
      }
    };
    walk(path.join(ROOT, 'src'));

    expect(
      unknown,
      `these hold a whole store and are neither always-mounted nor excused:\n${unknown.join('\n')}`
    ).toEqual([]);
    expect(
      offenders,
      `whole-store subscriptions in always-mounted screens:\n  ${offenders.join('\n  ')}`
    ).toEqual([]);
  });

  /** A stale allowlist entry is worse than none: it silently excuses a real one. */
  it('the whole-store allowlist has no stale entries', () => {
    const existing = new Set<string>();
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.tsx$/.test(e.name)) existing.add(e.name.replace(/\.tsx$/, ''));
      }
    };
    walk(path.join(ROOT, 'src'));
    for (const name of Object.keys(ALLOWED_WHOLE_STORE)) {
      expect(existing.has(name), `${name} is allowlisted but no such file exists`).toBe(true);
    }
  });
});

describe('the app does not poll the reading engine', () => {
  const app = read('src/App.tsx');

  /**
   * A one-second interval that touches state re-renders the tree sixty times a
   * minute for no reason. The session clock only needs to move when a session is
   * actually running, so it is guarded — and that guard is what this pins.
   */
  it('the session tick is gated on a running session', () => {
    // Pinned as a shape, not as a number. The interval was 1000 ms and is now 500
    // so the readout from the wall clock does not stutter — and an assertion on the
    // literal stopped the code improving while saying nothing about the property it
    // exists to protect, which is that a state-touching interval only runs while a
    // session is running.
    const match = app.match(/setInterval\(\(\) => tick\(\), (\d+)\)/);
    expect(match).not.toBeNull();
    const at = app.indexOf(match![0]);
    const before = app.slice(Math.max(0, at - 500), at);
    expect(before).toMatch(/if \(!isRunning\) return;/);
    // Anything faster than a few times a second is waste; anything slower would
    // make the stopwatch visibly lag.
    expect(Number(match![1])).toBeGreaterThanOrEqual(250);
    expect(Number(match![1])).toBeLessThanOrEqual(1000);
  });

  /** The due-task check is once a minute, which is fine; more than that is not. */
  it('the due-task check is not faster than once a minute', () => {
    const at = app.indexOf('setInterval(checkDueTasks');
    expect(at).toBeGreaterThan(-1);
    const after = app.slice(at, at + 60);
    expect(after).toContain('60000');
  });
});

describe('the reading window bounds the work', () => {
  const engine = read('engine/server/src/ai/engine.ts');
  const store = read('engine/server/src/db/store.ts');
  const mtproto = read('engine/server/src/telegram/mtproto.ts');
  const sync = read('engine/server/src/pipeline/sync.ts');

  /**
   * The engine has to publish what it read, or the app reads a file from hours ago
   * and looks broken while everything is working.
   *
   * This is the single reason the app showed nothing: the engine read messages,
   * produced good classes, wrote them to its own tables, and nobody ever called the
   * export. Doing it at the end of the run rather than trusting the app to remember
   * is what makes it impossible for the two halves to drift apart.
   */
  it('publishes the export itself when a run ends', () => {
    const at = sync.indexOf('export async function runAnalysisQueue');
    expect(at).toBeGreaterThan(-1);
    const body = sync.slice(at, at + 14000);
    expect(body).toContain('buildScheduleExport');
    expect(body).toContain('SCHEDULE_FILE');
  });

  /**
   * One of the channels is an open group, so its announcements share a stream with
   * students talking to each other. Nothing in the database recorded who sent a
   * message, so the engine was reading the class's own chatter as a timetable.
   */
  it('tells a group announcement from a member talking', () => {
    expect(mtproto).toMatch(/function isGroupPost/);
    // A user peer is a person; anything else is the conversation itself.
    expect(mtproto).toMatch(/from\.user \|\| from\.userId/);
    // And it is filtered before storage, so the quota is never spent on chatter.
    expect(store).toMatch(/messages\.filter\(\(m\) => m\.isPost !== false\)/);
    expect(store).toMatch(/is_post: m\.isPost === false \? 0 : 1/);
  });

  it('never deletes messages when narrowing anything', () => {
    // The group-cleanup route may remove chatter, and only chatter.
    const at = sync.indexOf('export async function runAnalysisQueue');
    const pruning = sync.slice(at, at + 14000);
    expect(pruning).not.toMatch(/DELETE FROM messages/);
  });


  /**
   * The window has to be applied where messages are *selected*, not only where they
   * are counted. Counting is what the student sees; selecting is what the AI is
   * asked to read.
   */
  it('the queue only offers messages inside the window', () => {
    const at = engine.indexOf('export function unanalyzedMessages');
    expect(at).toBeGreaterThan(-1);
    const queue = engine.slice(at, engine.indexOf('export type { Analysis', at));
    // The clause lives in a variable now (an explicit id list bypasses it), so the
    // guard looks for the rule rather than for its place in one long string.
    expect(queue).toMatch(/m\.date >= \?/);
    expect(queue).toContain('windowStartSec()');
  });

  /**
   * Named messages are not narrowed by the window.
   *
   * "Verify these readings" deletes the analyses it is handed and re-queues them by
   * id. While the queue still applied the window to explicit ids, a reading older
   * than the window was deleted and could never be read again — the route answered
   * "queued: n" while destroying the very thing it was asked to check.
   */
  it('an explicit list of ids is not narrowed by the window', () => {
    const at = engine.indexOf('export function unanalyzedMessages');
    const queue = engine.slice(at, engine.indexOf('export type { Analysis', at));
    expect(queue).toMatch(/const windowClause = explicit \?/);
    expect(queue).toContain('explicit ? [] : [windowStartSec()]');
  });

  /**
   * `created_at` is when the engine happened to fetch a message, not when it was
   * sent. Filtering on it is the version that silently does nothing after a backfill:
   * a month of history all gets stamped with today's date, so every message looks
   * like it is inside the window.
   */
  it('the window is measured on the message date, not the read date', () => {
    const at = engine.indexOf('function windowStartSec');
    expect(at).toBeGreaterThan(-1);
    expect(engine.slice(at, at + 300)).toContain('Math.floor(Date.now() / 1000)');
    const counts = engine.slice(engine.indexOf('export function pendingMessageCount'), at);
    expect(counts).not.toContain('created_at');
  });

  it('narrowing the window drops the stale readings', () => {
    const at = engine.indexOf('export function pruneAnalysisToWindow');
    expect(at).toBeGreaterThan(-1);
    const prune = engine.slice(at, at + 900);
    expect(prune).toContain('DELETE FROM analysis');
    // Never the messages themselves: the window decides what is read, not what exists.
    expect(prune).not.toContain('DELETE FROM messages');
  });

  /**
   * The two halves of the window have to agree on the same column.
   *
   * This is not hypothetical: the queue was left filtering on `created_at` while
   * being handed epoch seconds. `created_at` is milliseconds, so the comparison was
   * against a number roughly a thousand times too small — which quietly made the
   * window mean nothing, and the backlog stayed at 807. A test that only checked
   * "is there a date filter" would have passed it.
   */
  it('the window filter and the window value use the same clock', () => {
    const at = engine.indexOf('export function unanalyzedMessages');
    expect(at).toBeGreaterThan(-1);
    // Read the whole function, not a fixed window of characters: the comment above
    // it has grown before, and a byte count that happens to cut the SQL in half
    // makes this pass or fail for reasons unrelated to the clock it guards.
    const queue = engine.slice(at, engine.indexOf('export type { Analysis', at));
    expect(queue).toMatch(/m\.date >= \?/);
    expect(queue).toMatch(/windowStartSec\(/);
    expect(queue).not.toMatch(/created_at/);
  });
});
