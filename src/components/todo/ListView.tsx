import { useEffect, useMemo, useState } from 'react';
import { Search, CalendarClock, User, Layers, Eraser } from 'lucide-react';
import { useTaskStore, type TaskScope } from '@/stores/taskStore';
import { dayKey } from '@/stores/focusStore';
import type { Task } from '@/types';
import { TaskCard } from './TaskCard';
import { Input } from '../ui/Button';
import { Toggle } from '../common/Toggle';
import { cn } from '@/lib/utils';

/**
 * The task list, with the two kinds of work kept apart.
 *
 * A class is not a task. Your timetable lives in the planner as a recurring
 * commitment; what a class creates is dated work. That distinction is the whole
 * point of this screen: a week of tuition must never read as a week of chores,
 * and the student's own long-term work must never be buried under papers they
 * have already sat.
 *
 * So there are two lanes, chosen with a filter rather than by convention, and the
 * list groups by when things are due so a busy fortnight reads at a glance.
 */
type Lane = { key: string; title: string; hint: string; tasks: Task[] };

/** How far ahead the day-by-day lanes go before everything else is "Later". */
const HORIZON_DAYS = 14;

export function ListView() {
  const tasks = useTaskStore((s) => s.tasks);
  const scope = useTaskStore((s) => s.scope);
  const setScope = useTaskStore((s) => s.setScope);
  const groupByDue = useTaskStore((s) => s.groupByDue);
  const setGroupByDue = useTaskStore((s) => s.setGroupByDue);
  const clearStaleClassWork = useTaskStore((s) => s.clearStaleClassWork);
  const [search, setSearch] = useState('');

  const today = dayKey();

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (scope === 'class' && t.origin !== 'class') return false;
      if (scope === 'mine' && t.origin === 'class') return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.description ?? '').toLowerCase().includes(q) ||
        (t.relatedClass ?? '').toLowerCase().includes(q)
      );
    });
  }, [tasks, search, scope]);

  const lanes = useMemo(() => buildLanes(visible, today, groupByDue), [visible, today, groupByDue]);

  const counts = useMemo(
    () => ({
      all: tasks.length,
      class: tasks.filter((t) => t.origin === 'class').length,
      mine: tasks.filter((t) => t.origin !== 'class').length,
    }),
    [tasks]
  );

  const stale = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.origin === 'class' &&
          t.status !== 'completed' &&
          Boolean(t.dueDate) &&
          (t.dueDate as string) < today
      ).length,
    [tasks, today]
  );

  // Escape clears the search, the way every list should behave.
  useEffect(() => {
    if (!search) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSearch('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [search]);

  const scopes: Array<{ id: TaskScope; label: string; icon: typeof Search; count: number }> = [
    { id: 'all', label: 'Everything', icon: Search, count: counts.all },
    { id: 'class', label: 'From classes', icon: CalendarClock, count: counts.class },
    { id: 'mine', label: 'Mine', icon: User, count: counts.mine },
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-3xl font-bold text-white">Tasks</h2>
        <div className="relative w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <Input
            placeholder="Search tasks…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10"
            aria-label="Search tasks"
          />
        </div>
      </div>

      {/* Which kind of work, and how it is ordered. */}
      <div className="flex flex-wrap items-center gap-2">
        {scopes.map((s) => {
          const Icon = s.icon;
          const active = scope === s.id;
          return (
            <button
              key={s.id}
              onClick={() => setScope(s.id)}
              aria-pressed={active}
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors',
                active
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                  : 'border-white/10 text-slate-400 hover:text-slate-100 hover:border-white/20'
              )}
            >
              <Icon className="h-3 w-3" />
              {s.label}
              <span className="text-[10px] opacity-80 tabular-nums">{s.count}</span>
            </button>
          );
        })}

        <span className="flex-1" />

        <label className="flex items-center gap-2 text-[11px] text-slate-400 select-none">
          <Layers className="h-3 w-3" />
          Group by date
          <Toggle checked={groupByDue} onChange={setGroupByDue} label="Group by due date" size="sm" />
        </label>

        {stale > 0 && (
          <button
            onClick={() => clearStaleClassWork(today)}
            title="Remove unticked class work from before today. Your own tasks are never touched."
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium
                       border border-white/10 text-slate-400 hover:text-slate-100 hover:border-white/20
                       transition-colors"
          >
            <Eraser className="h-3 w-3" />
            Clear {stale} past
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="text-center py-12 text-slate-500">
          {tasks.length === 0
            ? 'Nothing here yet. Add a task, or send work from your classes in from the Classes screen.'
            : 'Nothing matches.'}
        </div>
      ) : (
        <div className="space-y-7">
          {lanes.map((lane) => (
            <section key={lane.key} className="space-y-2.5">
              {/* The rule used to be a flex child inside a baseline-aligned row.
                  An empty span's baseline is its bottom edge, so the hairline landed
                  on the text baseline and the section read as struck through.
                  Centring the row puts the rule where it belongs. */}
              <div className="flex items-center gap-2.5">
                <h3
                  className={cn(
                    'text-[11px] font-semibold uppercase tracking-wider',
                    lane.key === 'overdue' ? 'text-rose-300' : 'text-slate-300'
                  )}
                >
                  {lane.title}
                </h3>
                {lane.hint && <span className="text-[10.5px] text-slate-400">{lane.hint}</span>}
                <span className="flex-1 h-px bg-white/10" />
                <span className="text-[10.5px] text-slate-400 tabular-nums">{lane.tasks.length}</span>
              </div>
              <div className="space-y-2.5">
                {lane.tasks.map((task) => (
                  <TaskCard key={task.id} task={task} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Group into lanes the student can act on.
 *
 * Overdue and today come first because they are the reason anyone opens the app.
 * Dated work is then grouped by day for the next fortnight, and anything further
 * out is "Later". Work with no date goes under its own heading, because a
 * long-term goal genuinely has no deadline and sorting it into a week would be a
 * small lie about when it is meant to happen.
 */
function buildLanes(tasks: Task[], today: string, group: boolean): Lane[] {
  const lanes: Lane[] = [];
  const push = (key: string, title: string, hint: string, list: Task[]) => {
    if (list.length) lanes.push({ key, title, hint, tasks: list });
  };

  const open = tasks.filter((t) => t.status !== 'completed');
  const done = tasks.filter((t) => t.status === 'completed');

  const dated = open
    .filter((t): t is Task & { dueDate: string } => Boolean(t.dueDate))
    .sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99')
    );
  const undated = open.filter((t) => !t.dueDate);

  push(
    'overdue',
    'Overdue',
    'past its date',
    dated.filter((t) => t.dueDate < today)
  );
  push(
    'today',
    'Today',
    new Date().toLocaleDateString('en-GB'),
    dated.filter((t) => t.dueDate === today)
  );

  const horizon = addDays(today, HORIZON_DAYS);

  if (group) {
    // One pass to bucket by day, rather than rescanning the list per day.
    const byDay = new Map<string, Task[]>();
    for (const t of dated) {
      if (t.dueDate <= today) continue;
      const bucket = byDay.get(t.dueDate);
      if (bucket) bucket.push(t);
      else byDay.set(t.dueDate, [t]);
    }
    for (const day of [...byDay.keys()].sort()) {
      if (day > horizon) break;
      push(day, fmtDay(day), '', byDay.get(day) ?? []);
    }
    push('later', 'Later', `beyond ${fmtDay(horizon)}`, dated.filter((t) => t.dueDate > horizon));
  } else {
    push('upcoming', 'Upcoming', `${dated.length} dated`, dated);
  }

  push('someday', 'No date', 'long-term', undated);
  push('done', 'Completed', `${done.length} done`, done);
  return lanes;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function fmtDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}
