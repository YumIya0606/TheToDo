import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Flame,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  PlayCircle,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import { useTaskStore } from '@/stores/taskStore';
import { usePlannerStore, dayCommitments, toMinutes, todayKey } from '@/stores/plannerStore';
import { useFocusStore, dayKey } from '@/stores/focusStore';
import { useUIStore } from '@/stores/uiStore';
import { InteractivePriorityBadge } from '../tasks/InteractivePriorityBadge';
import { linksIn, stripUrls } from '../todo/TaskCard';
import { cn } from '@/lib/utils';

/**
 * The screen you land on: what is happening today, and the one thing to do next.
 *
 * It used to be four counters and a five-item list, which answered a question
 * nobody asks ("how many tasks exist") and left the bottom of the window empty.
 * The counters are still here, but the middle of the screen now carries the three
 * facts that decide what a student does in the next hour: what the timetable says
 * is happening now, how much has been studied today, and what is actually due.
 *
 * It also had a checkbox that did nothing. Subtasks in the expanded row called an
 * empty `onChange`, so ticking one in the overview had no effect anywhere.
 */
export function DashboardView() {
  const tasks = useTaskStore((s) => s.tasks);
  const toggleSubtask = useTaskStore((s) => s.toggleSubtask);
  const updateTask = useTaskStore((s) => s.updateTask);

  const commitments = usePlannerStore((s) => s.commitments);
  const analytics = useFocusStore((s) => s.studyAnalytics);
  const setSubject = useFocusStore((s) => s.setSubject);
  const setActiveTask = useFocusStore((s) => s.setActiveTask);
  const toggleFocusMode = useFocusStore((s) => s.toggleFocusMode);
  const currentSessionSeconds = useFocusStore((s) => s.currentSessionSeconds);
  const isActive = useFocusStore((s) => s.isActive);

  const setView = useUIStore((s) => s.setView);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'urgent' | 'in_progress' | 'completed'>('all');

  const today = dayKey();
  const now = new Date();
  const minutesNow = now.getHours() * 60 + now.getMinutes();

  const open = useMemo(() => tasks.filter((t) => t.status !== 'completed'), [tasks]);

  const dueToday = useMemo(
    () => open.filter((t) => t.dueDate === today).length,
    [open, today]
  );
  /**
   * Overdue, split into what still deserves attention and what has simply aged.
   *
   * Class work is a record of a specific day, so a paper from six weeks ago is not
   * a task any more — it is history. Counting it as "overdue" turned the screen
   * into a wall of nineteen red items that nobody was ever going to tick, which
   * teaches the student to ignore the number entirely. A week is the line.
   */
  const { overdue, staleOverdue } = useMemo(() => {
    const stale = (t: { dueDate?: string; origin?: string }) => {
      if (!t.dueDate || !t.dueDate) return false;
      const cutoff = shiftDays(today, -7);
      return t.origin === 'class' && t.dueDate < cutoff;
    };
    let recent = 0;
    let older = 0;
    for (const t of open) {
      if (!t.dueDate || t.dueDate >= today) continue;
      if (stale(t)) older += 1;
      else recent += 1;
    }
    return { overdue: recent, staleOverdue: older };
  }, [open, today]);

  /** Minutes recorded today across every subject, plus the session in progress. */
  const studiedToday = useMemo(() => {
    const bySubject = analytics[today] ?? {};
    const recorded = Object.values(bySubject).reduce((sum, s) => sum + s, 0);
    return recorded + currentSessionSeconds;
  }, [analytics, today, currentSessionSeconds]);

  /**
   * Days in a row with any recorded study, ending today or yesterday.
   *
   * Yesterday is allowed to start the streak because the app is opened in the
   * morning, before anything has been recorded — a streak that breaks at midnight
   * teaches the student to distrust it.
   */
  const streak = useMemo(() => {
    const has = (key: string) => Object.values(analytics[key] ?? {}).some((s) => s > 0);
    const dayOffset = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() - n);
      return dayKey(d);
    };
    let count = 0;
    let i = has(dayOffset(0)) ? 0 : has(dayOffset(1)) ? 1 : -1;
    if (i < 0) return 0;
    for (; i < 400; i += 1) {
      if (!has(dayOffset(i))) break;
      count += 1;
    }
    return count;
  }, [analytics]);

  /** The timetable for today, in clock order, with a marker for what is on now. */
  const todayClasses = useMemo(() => {
    const list = dayCommitments(commitments, now.getDay(), now).map((c) => {
      const start = toMinutes(c.startTime);
      const end = toMinutes(c.endTime);
      return {
        ...c,
        start,
        end,
        live: minutesNow >= start && minutesNow < end,
        next: start > minutesNow,
      };
    });
    return list.sort((a, b) => a.start - b.start);
  }, [commitments, now, minutesNow]);

  const liveClass = todayClasses.find((c) => c.live);
  const nextClass = todayClasses.find((c) => c.next);
  /** Minutes of the day not already spoken for by the timetable. */
  const freeToday = Math.max(0, 1440 - todayClasses.reduce((sum, c: { end: number; start: number }) => sum + (c.end - c.start), 0));

  const stats = [
    { label: 'Due today', value: dueToday, icon: Clock, color: 'text-cyan-300', to: 'list' as const, tone: 'cyan' },
    { label: overdue > 0 ? 'Overdue' : 'Overdue', value: overdue, sub: staleOverdue > 0 ? `+${staleOverdue} older` : undefined, icon: AlertTriangle, color: overdue > 0 ? 'text-rose-300' : 'text-slate-400', to: 'list' as const, tone: overdue > 0 ? 'rose' : 'plain' },
    { label: 'In progress', value: tasks.filter((t) => t.status === 'in_progress').length, icon: Sparkles, color: 'text-blue-300', to: 'kanban' as const, tone: 'cyan' },
    { label: 'Done', value: tasks.filter((t) => t.status === 'completed').length, icon: CheckCircle2, color: 'text-emerald-300', to: 'list' as const, tone: 'plain' },
  ];

  const filteredTasks = useMemo(
    () =>
      tasks
        // Aged class work is not "next", whatever the filter says. It is still in
        // the task list, and the note below says how many and where.
        .filter((t) => !(t.origin === 'class' && t.dueDate && t.dueDate < shiftDays(today, -7)))
        // "All" means every open task, not every task: this panel is called "what is
        // next", and a struck-through item at the top of it answers a question nobody
        // asked. Finished work has its own chip, and its own count above.
        .filter((t) => (filter === 'all' ? t.status !== 'completed' : false)
          || (filter === 'urgent' ? t.priority === 'urgent' && t.status !== 'completed' : t.status === filter))
        // What needs attention first: dated before undated, then by due date.
        .sort((a, b) => {
          const ad = a.dueDate ?? '9999-99-99';
          const bd = b.dueDate ?? '9999-99-99';
          if (ad !== bd) return ad.localeCompare(bd);
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        })
        .slice(0, 6),
    [tasks, filter, today]
  );

  const startOnTask = (taskId: string, category?: string) => {
    if (category) setSubject(category);
    setActiveTask(taskId);
    if (!isActive) toggleFocusMode();
  };

  const hours = Math.floor(studiedToday / 3600);
  const mins = Math.round((studiedToday % 3600) / 60);

  return (
    <div className="space-y-7 animate-in fade-in duration-500">
      {/* Hello, and the three facts that decide the next hour. */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold bg-gradient-to-r from-cyan-300 to-blue-400 bg-clip-text text-transparent">
            {greeting()}
          </h2>
          <p className="text-slate-400 mt-1 text-sm">
            {now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
            {liveClass
              ? ` · ${liveClass.label} is on now`
              : nextClass
                ? ` · ${nextClass.label} at ${nextClass.startTime}`
                : todayClasses.length > 0
                  ? ' · nothing more in the timetable today'
                  : ' · nothing in the timetable today'}
          </p>
        </div>

        {/* Two badges, and both of them do something. A "0 days in a row" that just
            sits there is a reminder that you have not started; pressing it takes you
            to where you would. */}
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setView('planner')}
            title={streak > 0 ? 'Your streak, kept by recording any study time' : 'Record some study time to start a streak'}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/10 hover:border-amber-400/40 transition-colors"
          >
            <Flame className={cn('h-4 w-4', streak > 0 ? 'text-amber-300' : 'text-slate-500')} />
            {streak > 0 ? (
              <>
                <span className="text-sm text-white tabular-nums font-medium">{streak}</span>
                <span className="text-[11px] text-slate-300">day{streak === 1 ? '' : 's'} in a row</span>
              </>
            ) : (
              <span className="text-[11.5px] text-slate-300">Start a streak</span>
            )}
          </button>
          <button
            onClick={() => (isActive ? undefined : toggleFocusMode())}
            title={studiedToday > 0 ? 'Study time recorded today' : 'Open Focus Mode and start a session'}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/10 hover:border-cyan-400/40 transition-colors"
          >
            <Clock className="h-4 w-4 text-cyan-300" />
            <span className="text-sm text-white tabular-nums font-medium">
              {hours > 0 ? `${hours}h ${mins}m` : `${mins}m`}
            </span>
            <span className="text-[11px] text-slate-300">
              {studiedToday > 0 ? 'studied today' : '· start a session'}
            </span>
          </button>
        </div>
      </div>

      {/* Counters, each one a way in rather than a number to look at. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((stat) => (
          <button
            key={stat.label}
            onClick={() => setView(stat.to)}
            className={cn(
              'card-3d text-left h-[84px] p-4 rounded-2xl bg-[#0f2442]/50 border border-cyan-900/30',
              'flex flex-col justify-between hover:border-cyan-500/40 transition-colors'
            )}
          >
            <div className="flex items-center justify-between">
              <span className="text-slate-300 text-[11.5px] font-medium tracking-wide">{stat.label}</span>
              <stat.icon className={cn('icon-pop h-4 w-4', stat.color)} />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-white tabular-nums leading-none">{stat.value}</span>
              {'sub' in stat && stat.sub && (
                <span className="text-[10px] text-amber-300/90">{stat.sub}</span>
              )}
            </div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* The timetable slice for today. */}
        <section className="xl:col-span-1 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-cyan-50 uppercase tracking-wider">Today</h3>
            <button
              onClick={() => setView('planner')}
              className="text-[11px] text-slate-400 hover:text-cyan-300 transition-colors flex items-center gap-1"
            >
              Planner <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {todayClasses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-5 text-center">
              <CalendarClock className="h-5 w-5 mx-auto text-slate-600 mb-2" />
              <p className="text-[12.5px] text-slate-400">Nothing in the timetable today.</p>
              <button
                onClick={() => setView('planner')}
                className="mt-2 text-[11.5px] text-cyan-400 hover:text-cyan-300"
              >
                Add a commitment
              </button>
            </div>
          ) : (
            <>
            <ul className="space-y-2">
              {todayClasses.map((c) => (
                <li
                  key={c.id}
                  className={cn(
                    'rounded-xl border px-3.5 py-2.5 flex items-center gap-3',
                    c.live
                      ? 'bg-cyan-500/10 border-cyan-500/40'
                      : 'bg-white/[0.025] border-white/8'
                  )}
                >
                  <span className="text-[11px] text-slate-400 tabular-nums w-[74px] shrink-0">
                    {c.startTime}–{c.endTime}
                  </span>
                  <span className="text-[13px] text-slate-100 truncate flex-1">{c.label}</span>
                  {c.live && (
                    <span className="text-[10px] uppercase tracking-wider text-cyan-200 bg-cyan-500/20 px-1.5 py-0.5 rounded">
                      now
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {/* Says what the empty column means, instead of leaving a void beside a
                filled one. */}
            <p className="text-[11.5px] text-slate-400 px-1 pt-0.5">
              {freeToday > 0
                ? `${Math.floor(freeToday / 60)}h ${freeToday % 60}m of the day is free.`
                : 'The whole day is accounted for.'}
            </p>
            </>
          )}
        </section>

        {/* Recent work, filterable, with controls that actually work. */}
        <section className="xl:col-span-2 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-cyan-50 uppercase tracking-wider">What is next</h3>
            <div className="flex gap-1.5">
              {(['all', 'urgent', 'in_progress', 'completed'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  className={cn(
                    'px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors',
                    filter === f
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                      : 'text-slate-400 border border-transparent hover:bg-white/5 hover:text-slate-200'
                  )}
                >
                  {f === 'in_progress' ? 'In progress' : f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {staleOverdue > 0 && (
            <p className="text-[11px] text-amber-300/85 px-1">
              {staleOverdue} older class task{staleOverdue === 1 ? '' : 's'} left out —{' '}
              {staleOverdue === 1 ? 'it is' : 'they are'} past{' '}
              {staleOverdue === 1 ? 'its' : 'their'} week. Clear {staleOverdue === 1 ? 'it' : 'them'} from{' '}
              <button onClick={() => setView('list')} className="underline hover:text-amber-200">
                the task list
              </button>
              .
            </p>
          )}

          {filteredTasks.length === 0 ? (
            <div className="text-center py-12 rounded-2xl border border-dashed border-cyan-900/30 bg-[#0f2442]/20">
              <p className="text-slate-400 text-sm">Nothing here yet.</p>
              <button
                onClick={() => setView('list')}
                className="mt-2 text-[11.5px] text-cyan-400 hover:text-cyan-300"
              >
                Go to the task list
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredTasks.map((task) => {
                const expanded = expandedId === task.id;
                const links = linksIn(task.description);
                const note = stripUrls(task.description);
                return (
                  <div key={task.id}>
                    <div
                      onClick={() => setExpandedId(expanded ? null : task.id)}
                      className={cn(
                        'flex items-center gap-3 p-3.5 rounded-xl border transition-all cursor-pointer',
                        expanded
                          ? 'bg-[#0f2442] border-cyan-500/30'
                          : 'bg-[#0f2442]/30 border-cyan-900/20 hover:border-cyan-500/25 hover:bg-[#0f2442]/50'
                      )}
                    >
                      <InteractivePriorityBadge task={task} />

                      <div className="flex-1 min-w-0">
                        <h4
                          className={cn(
                            'font-medium truncate text-[13.5px]',
                            task.status === 'completed' ? 'text-slate-500 line-through' : 'text-white'
                          )}
                        >
                          {task.relatedClass && task.title.startsWith(task.relatedClass + ' — ')
                            ? task.title.slice(task.relatedClass.length + 3)
                            : task.title}
                        </h4>
                        <p className="text-slate-400 text-[11px] truncate">
                          {task.category || 'General'}
                          {' · '}
                          {task.dueDate
                            ? task.dueDate === today
                              ? 'due today'
                              : task.dueDate < today
                                ? `overdue since ${task.dueDate}`
                                : task.dueDate
                            : 'no due date'}
                        </p>
                      </div>

                      {task.status !== 'completed' && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            startOnTask(task.id, task.category);
                          }}
                          title={`Study this on ${task.category || 'a subject'}`}
                          aria-label={`Start a study session on ${task.title}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-cyan-500/10 transition-colors shrink-0"
                        >
                          <PlayCircle className="h-4 w-4" />
                        </button>
                      )}

                      <ChevronDown
                        className={cn(
                          'h-4 w-4 text-slate-500 shrink-0 transition-transform',
                          expanded && 'rotate-180'
                        )}
                      />
                    </div>

                    {expanded && (
                      <div className="mt-1.5 ml-6 p-4 rounded-xl bg-[#060f1c] border border-cyan-900/30 animate-in slide-down fade-in duration-200 space-y-3">
                        {note && (
                          <p className="text-slate-300 text-[12.5px] whitespace-pre-line">{note}</p>
                        )}

                        {links.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {links.map((url) => (
                              <a
                                key={url}
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] px-2 py-1 rounded border border-cyan-500/25 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20"
                              >
                                {/zoom/.test(url) ? 'Zoom link' : /youtu/.test(url) ? 'Recording' : 'Open link'}
                              </a>
                            ))}
                          </div>
                        )}

                        {task.subtasks && task.subtasks.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider">
                              Subtasks
                            </p>
                            {task.subtasks.map((subtask) => (
                              <label
                                key={subtask.id}
                                className="flex items-center gap-2.5 cursor-pointer group/subtask"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={subtask.isCompleted}
                                  // Was an empty handler: ticking a subtask in the
                                  // overview changed nothing at all.
                                  onChange={() => toggleSubtask(task.id, subtask.id)}
                                  className="w-4 h-4 rounded border-cyan-900/50 bg-[#0a192f] text-cyan-500 focus:ring-cyan-500/50"
                                />
                                <span
                                  className={cn(
                                    'text-[12.5px] transition-all',
                                    subtask.isCompleted
                                      ? 'text-slate-500 line-through'
                                      : 'text-slate-300 group-hover/subtask:text-white'
                                  )}
                                >
                                  {subtask.title}
                                </span>
                              </label>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            onClick={() => updateTask(task.id, { status: task.status === 'completed' ? 'todo' : 'completed' })}
                            className="text-[11px] px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors"
                          >
                            {task.status === 'completed' ? 'Mark not done' : 'Mark done'}
                          </button>
                          <button
                            onClick={() => setView('list')}
                            className="text-[11px] px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors flex items-center gap-1"
                          >
                            Open in list <ChevronRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** Shift a YYYY-MM-DD key by a number of days, without a timezone round-trip. */
function shiftDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** A greeting that matches the hour, so the first line is not a label. */
function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Still up?';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 22) return 'Good evening';
  return 'Late night session';
}

// `todayKey` is imported for its side-effect-free re-export only if a caller needs
// it; keeping the import explicit documents that the dashboard uses the planner's
// notion of "today" rather than inventing a third one.
void todayKey;
