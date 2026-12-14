import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CalendarClock,
  ChevronDown,
  ExternalLink,
  Plus,
  RefreshCw,
  Video,
  FileText,
  Zap,
  AlertTriangle,
  CheckCircle2,
  ListTodo,
  Settings2,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { usePlannerStore } from '@/stores/plannerStore';
import { useTaskStore } from '@/stores/taskStore';
import {
  commitDrafts,
  draftsFromEvents,
  type TaskDraft,
} from '@/lib/classRadarTasks';
import { ChannelsPanel } from './ChannelsPanel';
import type { ScheduleFeed } from '@/lib/useSchedule';
import {
  fmtDate,
  fmtRange,
  isUpcoming,
  todayISO,
  toPlannerSubject,
  type RadarBooster,
  type RadarEvent,
} from '@/lib/classRadar';
import { cn } from '@/lib/utils';

type Tab = 'classes' | 'study-plan';

const KIND_LABEL: Record<string, string> = {
  zoom: 'Zoom',
  youtube: 'Video',
  pdf: 'PDF',
  drive: 'Drive',
  form: 'Form',
  tg: 'Telegram',
  website: 'Web',
  web: 'Link',
};

/**
 * What a status is called on screen.
 *
 * The pill printed the engine's own word — `scheduled`, `postponed`, `rescheduled`
 * — in lowercase, next to a title and an action that are in English. The vocabulary
 * belongs to the reader, not to the database.
 */
const STATUS_LABEL: Record<string, string> = {
  scheduled: 'Scheduled',
  rescheduled: 'Moved',
  postponed: 'Postponed',
  cancelled: 'Cancelled',
  started: 'Under way',
  completed: 'Done',
};

const STATUS_STYLE: Record<string, string> = {
  scheduled: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  rescheduled: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  postponed: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  cancelled: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  started: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  completed: 'bg-slate-500/15 text-slate-400 border-slate-500/25',
};

export function ClassesView({
  feed,
  onOpenSettings,
}: {
  feed: ScheduleFeed;
  onOpenSettings?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('classes');
  // Twenty rows is a sensible default for a panel, but a default the student can
  // lift — not a silent ceiling.
  const [showAllPast, setShowAllPast] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [added, setAdded] = useState<Record<number, boolean>>({});
  const [drafts, setDrafts] = useState<TaskDraft[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const commitments = usePlannerStore((s) => s.commitments);
  const addCommitment = usePlannerStore((s) => s.addCommitment);
  // Subscribed narrowly: the task list is large and only this panel reads it.
  const tasks = useTaskStore((s) => s.tasks);
  const clearStaleClassWork = useTaskStore((s) => s.clearStaleClassWork);

  // The same instance the whole app uses, handed down rather than loaded again.
  const { data, error: feedError, refresh } = feed;

  useEffect(() => {
    setError(feedError);
  }, [feedError]);

  useEffect(() => {
    if (!data) return;
    setDrafts(draftsFromEvents(data.events, tasks, commitments));
  }, [data, tasks, commitments]);

  const doRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } catch (err) {
      setError(`Could not read the schedule: ${(err as Error)?.message ?? String(err)}`);
    } finally {
      // Cleanup on the way out, not on the happy path. A single rejection used to
      // leave the button disabled and reading "Reading…" for the life of the
      // screen, with nothing said about why.
      setRefreshing(false);
    }
  }, [refresh]);

  const today = todayISO();

  /**
   * Class work whose date has passed.
   *
   * Counted with the same rule the clear action uses. It used to count only the
   * *unticked* ones while the action removed every past-dated class task — so the
   * banner promised "3 still unticked" and the click also deleted the paper the
   * student had finished yesterday.
   */
  const staleCount = useMemo(
    () =>
      tasks.filter(
        (t) => t.origin === 'class' && Boolean(t.dueDate) && (t.dueDate as string) < today
      ).length,
    [tasks, today]
  );

  const upcoming = useMemo(
    () =>
      (data?.events ?? [])
        .filter((e) => isUpcoming(e, today))
        .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)),
    [data, today]
  );

  const past = useMemo(
    () =>
      (data?.events ?? [])
        .filter((e) => !isUpcoming(e, today))
        .sort((a, b) => `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`)),
    [data, today]
  );

  /**
   * A class the engine read that the planner has no block for. Offered as a
   * one-click commitment rather than added automatically: the planner is the
   * student's own record of their week, and a class that moved for one week is
   * not a permanent weekly commitment.
   */
  const known = useMemo(() => {
    const set = new Set<string>();
    for (const c of commitments) {
      set.add(`${c.label.trim().toLowerCase()}|${c.startTime}`);
    }
    return set;
  }, [commitments]);

  /**
   * When a class has no announced end, it is added as one hour — which is what the
   * button has always said ("Add to Planner · 1h") and what its tooltip promises.
   *
   * It did not work: the function returned early unless `e.endTime` was set, so the
   * one-click route did nothing at all for every class whose end was never announced,
   * and the engine's own exports carry `endTime: null` for almost every event. The
   * button stayed on screen, the click did nothing, and nothing said why.
   */
  const oneHourAfter = (start: string): string => {
    const [h, m] = start.split(':').map(Number);
    const end = Math.min(h * 60 + m + 60, 23 * 60 + 50);
    return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  };

  const addToPlanner = (e: RadarEvent) => {
    // A date is required: `new Date('nullT00:00:00').getDay()` is NaN, which made a
    // commitment that no weekday ever matched — invisible on the timetable and
    // blocking the real class from being added later.
    if (!e.date || !e.startTime) return;
    const label = e.title;
    addCommitment({
      label,
      startTime: e.startTime,
      endTime: e.endTime ?? oneHourAfter(e.startTime),
      days: [new Date(`${e.date}T00:00:00`).getDay()],
      subject: toPlannerSubject(e.subject),
      source: 'classradar',
    });
    setAdded((a) => ({ ...a, [e.id]: true }));
  };

  return (
    <div className="space-y-8 pb-16">
      <PageHeader
        title="Classes"
        subtitle="Your tuition channels, read and explained — in the words your teachers actually used."
      />

      {/* Channels: what is being read, and how far each has got. */}
      <div className="pt-1">
        <p className="panel-title mb-2">Tuition channels</p>
        <ChannelsPanel onChanged={doRefresh} onOpenSettings={onOpenSettings} />
      </div>

      {/* What the reading engine last brought in. Settings owns the connections,
          the keys and the folder, so this strip is deliberately only the two
          actions you actually reach for from here. */}
      <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-200">Reading engine</p>
            <p className="text-xs text-slate-500 mt-0.5">
              {data
                ? // Read through a counter rather than straight off the object: a
                  // schedule file written by an older build can be missing a count,
                  // and one absent number should not take the whole screen with it.
                  `${fmtNum(data.counts?.messages)} messages read · ${fmtNum(
                    data.counts?.understood
                  )} understood · last export ${
                    data.generatedAt ? new Date(data.generatedAt).toLocaleString('en-GB') : 'unknown'
                  }`
                : 'Not running yet, or nothing has been read yet.'}
            </p>
          </div>
          <button
            onClick={doRefresh}
            disabled={refreshing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15
                       text-cyan-300 text-xs font-medium border border-cyan-500/30
                       hover:bg-cyan-500/25 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            {refreshing ? 'Reading…' : 'Refresh'}
          </button>
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-slate-400 text-xs
                       font-medium border border-white/10 hover:text-slate-200 hover:border-white/20
                       transition-colors"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Channels &amp; keys
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />
            <span>
              {error}
              {' '}Open <strong>Settings › Tuition channels</strong> and start the engine, then press Refresh.
            </span>
          </div>
        )}

        {/* Housekeeping. Imported class work is a record of a specific day, so
            once that day has passed it stops being a to-do. Your own tasks are
            never touched, and anything with no date stays because a recording to
            watch has no deadline to pass. */}
        {staleCount > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 rounded-lg bg-white/[0.02] border border-white/8 px-3 py-2">
            <p className="text-[11.5px] text-slate-400 min-w-0 flex-1">
              {staleCount} class task{staleCount === 1 ? '' : 's'} from before today, ticked or
              not.
            </p>
            <button
              onClick={() => {
                const n = clearStaleClassWork(today);
                setToast(
                  n
                    ? `Cleared ${n} past class task${n === 1 ? '' : 's'}. Your own tasks are untouched.`
                    : 'Nothing to clear.'
                );
              }}
              className="px-2.5 py-1 rounded-lg bg-white/5 text-slate-300 text-[11px] font-medium
                         border border-white/10 hover:bg-white/10 transition-colors"
            >
              Clear past class work
            </button>
          </div>
        )}
      </div>

      {data && (
        <>
          {/* Counts */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat label="Upcoming" value={upcoming.length} accent />
        <Stat label="Study plan" value={fmtNum(data.counts?.boosterPosts)} />
        <Stat label="Links" value={fmtNum(data.counts?.links)} />
        <Stat label="Understood" value={fmtNum(data.counts?.understood)} />
          </div>

          {toast && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-lg px-3 py-2 text-[12px] bg-emerald-500/10 text-emerald-200 ring-1 ring-emerald-500/25"
          onAnimationComplete={() => setTimeout(() => setToast(null), 4000)}
        >
          {toast}
        </motion.div>
      )}

      {/* Send the work into the task list, where due-soon logic, the dashboard
          counts and reminders already live. */}
      {drafts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] px-3.5 py-2.5">
          <ListTodo className="h-4 w-4 text-cyan-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-cyan-100">
              {drafts.length} item{drafts.length === 1 ? '' : 's'} with something to do — papers,
              tests, recordings
            </p>
            <p className="text-[10.5px] text-cyan-200/60 truncate">
              {drafts
                .slice(0, 2)
                .map((d) => d.title)
                .join(' · ')}
              {drafts.length > 2 ? ` · +${drafts.length - 2} more` : ''}
            </p>
          </div>
          <button
            onClick={() => {
              const r = commitDrafts(drafts);
              const parts = [
                r.created ? `Added ${r.created}` : null,
                r.moved ? `moved ${r.moved} to ${r.moved === 1 ? 'its new date' : 'their new dates'}` : null,
              ].filter(Boolean);
              setToast(
                parts.length
                  ? `${parts.join(', ')} in your To-do list.`
                  : 'Your task list already matches what the channels say.'
              );
              setDrafts([]);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-200
                       text-xs font-semibold border border-cyan-500/35 hover:bg-cyan-500/30 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" /> Send {drafts.length} to tasks
          </button>
          <button
            onClick={() => setDrafts([])}
            className="text-[11px] text-cyan-200/60 hover:text-cyan-100 transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs */}
          <div className="flex items-center gap-1.5 border-b border-white/10">            {(
              [
                ['classes', `Classes (${upcoming.length + past.length})`, CalendarClock],
                ['study-plan', `Study plan (${data.boosterPlan?.length ?? 0})`, Zap],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors',
                  tab === key
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {tab === 'classes' ? (
            <div className="space-y-6">
              <EventList
                title="Upcoming"
                events={upcoming}
                open={open}
                setOpen={setOpen}
                today={today}
                known={known}
                added={added}
                onAdd={addToPlanner}
                emptyText="Nothing announced for the days ahead. Read your channels to fill this in."
              />
              {past.length > 0 && (
                <EventList
                  title="Recent"
                  events={showAllPast ? past : past.slice(0, 20)}
                  open={open}
                  setOpen={setOpen}
                  today={today}
                  known={known}
                  added={added}
                  onAdd={addToPlanner}
                  emptyText=""
                />
              )}
              {past.length > 20 && (
                <button
                  onClick={() => setShowAllPast((v) => !v)}
                  className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors"
                >
                  {showAllPast
                    ? 'Show only the newest 20'
                    : `Show all ${past.length} past classes`}
                </button>
              )}
            </div>
          ) : (
            <StudyPlanList plan={data.boosterPlan} />
          )}

          {data.notes?.length > 0 && (
            <div className="text-[10.5px] text-slate-600 space-y-1">
              {data.notes.map((n, i) => (
                <p key={i}>· {n}</p>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number | string | undefined; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className={cn('text-xl font-bold tabular-nums mt-0.5', accent ? 'text-cyan-300' : 'text-white')}>
        {fmtNum(value)}
      </p>
    </div>
  );
}

/** A missing count reads as an em dash rather than crashing the screen. */
function fmtNum(n: number | string | undefined): string {
  if (typeof n === 'string') return n;
  return typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString() : '—';
}

function EventList({
  title,
  events,
  open,
  setOpen,
  today,
  known,
  added,
  onAdd,
  emptyText,
}: {
  title: string;
  events: RadarEvent[];
  open: number | null;
  setOpen: (id: number | null) => void;
  today: string;
  known: Set<string>;
  added: Record<number, boolean>;
  onAdd: (e: RadarEvent) => void;
  emptyText: string;
}) {
  if (events.length === 0) {
    return emptyText ? (
      <p className="text-xs text-slate-600 italic py-4 text-center">{emptyText}</p>
    ) : null;
  }
  return (
    <div>
      <h2 className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 mb-2">
        {title}
      </h2>
      <div className="space-y-1.5">
        {events.map((e) => (
          <EventRow
            key={e.id}
            event={e}
            expanded={open === e.id}
            onToggle={() => setOpen(open === e.id ? null : e.id)}
            isToday={e.date === today}
            inPlanner={known.has(`${e.title.trim().toLowerCase()}|${e.startTime}`)}
            alreadyAdded={Boolean(added[e.id])}
            onAdd={() => onAdd(e)}
          />
        ))}
      </div>
    </div>
  );
}

function EventRow({
  event: e,
  expanded,
  onToggle,
  isToday,
  inPlanner,
  alreadyAdded,
  onAdd,
}: {
  event: RadarEvent;
  expanded: boolean;
  onToggle: () => void;
  isToday: boolean;
  inPlanner: boolean;
  alreadyAdded: boolean;
  onAdd: () => void;
}) {
  const subject = toPlannerSubject(e.subject);
  const canAdd = Boolean(e.date && e.startTime) && !inPlanner && !alreadyAdded;
  // Said on the control itself, because an hour is a guess the student should see.
  const assumedEnd = !e.endTime;

  return (
    <motion.div
      layout
      className={cn(
        'rounded-xl border overflow-hidden transition-colors',
        expanded
          ? 'border-cyan-500/30 bg-cyan-500/[0.05]'
          : 'border-white/10 bg-white/[0.02] hover:border-white/20'
      )}
    >
      <button onClick={onToggle} className="w-full text-left px-3 py-2.5 flex items-start gap-3">
        {/* Wide enough for "7 AM – 12 PM": the old 56px broke every real range into
            a line and an orphaned "PM", which is why the rows had unequal heights. */}
        <div className="w-[68px] shrink-0">
          <p className={cn('text-xs font-semibold', isToday ? 'text-cyan-300' : 'text-slate-300')}>
            {fmtDate(e.date)}
          </p>
          <p className="text-[10px] text-slate-500 tabular-nums mt-0.5">{fmtRange(e)}</p>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-sm text-white font-medium truncate">{e.title}</span>
            {e.isFullSyllabus && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                Full syllabus
              </span>
            )}
            <span
              className={cn(
                'px-1.5 py-0.5 rounded text-[10px] font-medium border',
                STATUS_STYLE[e.status] ?? STATUS_STYLE.scheduled
              )}
            >
              {STATUS_LABEL[e.status] ?? e.status}
            </span>
          </div>
          {e.action && <p className="text-[11px] text-amber-300/80 mt-0.5">→ {e.action}</p>}
        </div>

        <ChevronDown
          className={cn('h-4 w-4 text-slate-600 shrink-0 mt-0.5 transition-transform', expanded && 'rotate-180')}
        />
      </button>

      {expanded && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          className="border-t border-white/10 px-3 py-2.5 space-y-2.5"
        >
          {e.note && <p className="text-[12px] text-slate-400 leading-relaxed">{e.note}</p>}

          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-1.5 py-0.5 rounded bg-white/5 text-[10px] text-slate-400">{subject}</span>
            <span className="px-1.5 py-0.5 rounded bg-white/5 text-[10px] text-slate-400">
              {e.classType}
            </span>
            {canAdd && (
              <button
                onClick={onAdd}
                title={
                  assumedEnd
                    ? 'No end time was announced, so this is added as one hour'
                    : `Adds ${e.startTime}–${e.endTime} to your Planner`
                }
                className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium
                           bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors"
              >
                <Plus className="h-3 w-3" />
                Add to Planner{assumedEnd ? ' · 1h' : ''}
              </button>
            )}
            {inPlanner && (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25">
                <CheckCircle2 className="h-3 w-3" />
                In your Planner
              </span>
            )}
            {alreadyAdded && (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-cyan-300 bg-cyan-500/10 border border-cyan-500/25">
                <CheckCircle2 className="h-3 w-3" />
                Added
              </span>
            )}
          </div>

          {e.links.length > 0 && (
            <div className="flex gap-1.5 flex-wrap">
              {e.links.map((l, i) => (
                <a
                  key={i}
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 px-2 py-1 rounded text-[10px]
                             bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors"
                >
                  {l.kind === 'zoom' || l.kind === 'youtube' ? (
                    <Video className="h-3 w-3" />
                  ) : (
                    <FileText className="h-3 w-3" />
                  )}
                  {KIND_LABEL[l.kind] ?? 'Link'}
                  <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                </a>
              ))}
            </div>
          )}

          {e.sources.length > 0 && (
            <details className="text-[11px]">
              <summary className="cursor-pointer text-slate-500 hover:text-slate-300 transition-colors">
                {e.sources.length} source message{e.sources.length > 1 ? 's' : ''} from the channel
              </summary>
              <div className="mt-2 space-y-1.5">
                {e.sources.map((s) => (
                  <div key={s.messageId} className="rounded-lg bg-white/[0.03] border border-white/10 p-2">
                    <p className="text-[10px] font-mono text-slate-500">@{s.channel}</p>
                    {s.headline && <p className="text-[11.5px] text-slate-300 mt-0.5">{s.headline}</p>}
                    <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{s.original}</p>
                  </div>
                ))}
              </div>
            </details>
          )}
        </motion.div>
      )}
    </motion.div>
  );
}

/**
 * The daily "which questions, which tute, which episode" posts. Kept on its own
 * tab because it is study planning rather than a class, and mixing the two made
 * both harder to read.
 */
function StudyPlanList({ plan }: { plan: RadarBooster[] }) {
  if (plan.length === 0) {
    return (
      <p className="text-xs text-slate-600 italic py-4 text-center">
            No study plan read yet. These come from the physics theory channel once you read it.
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      {plan.map((b, i) => (
        <div
          key={`${b.postedAt}-${i}`}
          className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5 flex items-start gap-3"
        >
          <div className="w-14 shrink-0">
            <p className="text-[10px] font-mono text-slate-500">
              {new Date(b.postedAt * 1000).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
              })}
            </p>
            {b.episode != null && (
              <p className="text-xs font-semibold text-cyan-300 mt-0.5">EP {b.episode}</p>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              {b.kind && b.kind !== 'unknown' && (
                <span
                  className={cn(
                    'px-1.5 py-0.5 rounded text-[10px] font-medium border',
                    b.kind === 'speed'
                      ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                      : 'bg-violet-500/15 text-violet-300 border-violet-500/30'
                  )}
                >
                  {b.kind} booster
                </span>
              )}
              {b.tute && (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/5 text-slate-400">
                  {b.tute}
                </span>
              )}
              {(b.questions?.length ?? 0) > 0 && (
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] bg-white/5 text-slate-400"
                  title={b.questions.join(', ')}
                >
                  {b.questions.length} question{b.questions.length === 1 ? '' : 's'}:{' '}
                  {b.questions.slice(0, 8).join(', ')}
                  {b.questions.length > 8 ? ` +${b.questions.length - 8} more` : ''}
                </span>
              )}
            </div>
            {b.questions?.length ? (
              <p className="text-[10.5px] text-slate-500 mt-1 font-mono">
                {b.questions.join(', ')}
              </p>
            ) : null}
            {b.headline && <p className="text-[12.5px] text-slate-300 mt-1">{b.headline}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}
