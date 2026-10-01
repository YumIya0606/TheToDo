import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Moon, Sun, Sunrise, Sparkles } from 'lucide-react';
import type { Commitment, Task } from '@/types';
import { dayCommitments, commitmentDuration } from '@/stores/plannerStore';
import { cn } from '@/lib/utils';

/**
 * The day, drawn as a day.
 *
 * The planner answered "how much free time" and "how much study". It did not
 * answer "when". A student deciding what to do at 16:00 needs to see the shape of
 * the afternoon — where the gaps are, whether the free stretch is long enough to
 * sit down for two hours, and where the study has to fit around a class.
 *
 * So the free time is not one number here, it is the gaps. Anything over 45
 * minutes becomes a study block sized to that gap, because that is what the day
 * can actually hold.
 */

const START_HOUR = 5;
const END_HOUR = 24;
/** A gap shorter than this is a transition, not somewhere to study. */
const MIN_STUDY_GAP = 45;
const PX_PER_HOUR = 46;

interface Block {
  start: number;
  end: number;
  kind: 'busy' | 'sleep' | 'study' | 'task';
  label: string;
  subject?: string;
  commitment?: Commitment;
  task?: Task;
}

export interface DayTimelineProps {
  commitments: Commitment[];
  /** The weekday being shown, 0 = Sunday. */
  dayOfWeek: number;
  date: Date;
  /** Study-time analytics, seconds per subject, for the selected day. */
  studied: Record<string, number>;
  /** Study minutes per subject, from the intensity split. */
  allocation: Record<string, number>;
  tasks: Task[];
  /** Subjects the student chose to study, in the order they chose them. */
  subjectOrder: string[];
  onOpenTask?: (taskId: string) => void;
}

export function DayTimeline({
  commitments,
  dayOfWeek,
  date,
  studied,
  allocation,
  tasks,
  subjectOrder,
  onOpenTask,
}: DayTimelineProps) {
  const blocks = useMemo(
    () => buildBlocks(commitments, dayOfWeek, date, allocation, subjectOrder, tasks, studied),
    [commitments, dayOfWeek, date, allocation, subjectOrder, tasks, studied]
  );

  const now = new Date();
  const isToday = isSameDay(date, now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const top = (START_HOUR / 24) * 100;
  const height = ((END_HOUR - START_HOUR) / 24) * 100;

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#060f1c]/50 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h3 className="text-sm font-semibold text-white">The day</h3>
        <p className="text-[11px] text-slate-500">
          {new Date(date).toLocaleDateString('en-GB', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
        </p>
      </div>

      {/* Hour scale */}
      <div className="flex gap-3">
        <div className="w-9 shrink-0 text-[9px] text-slate-600 tabular-nums">
          {Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i).map((h) => (
            <div key={h} style={{ height: PX_PER_HOUR }} className="flex items-start justify-end pr-1">
              {h % 3 === 0 ? <span className="-translate-y-1.5">{h}</span> : null}
            </div>
          ))}
        </div>

        <div className="relative flex-1 rounded-xl bg-white/[0.02] border border-white/5 overflow-hidden">
          {/* Free-time shading: the whole column is available, and the gaps are
              what get measured against the goal. */}
          <div className="absolute inset-0" style={{ top: `${top}%`, height: `${height}%` }} />

          {blocks.map((b, i) => (
            <BlockRow key={`${b.kind}-${b.start}-${i}`} block={b} top={top} height={height} onOpenTask={onOpenTask} />
          ))}

          {isToday && nowMinutes > START_HOUR * 60 && nowMinutes < END_HOUR * 60 && (
            <div
              className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
              style={{ top: `${top + ((nowMinutes - START_HOUR * 60) / (END_HOUR * 60 - START_HOUR * 60)) * height}%` }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400 -ml-1" />
              <span className="h-px flex-1 bg-rose-400/60" />
            </div>
          )}
        </div>
      </div>

      <Legend />
    </div>
  );
}

function BlockRow({
  block,
  top,
  height,
  onOpenTask,
}: {
  block: Block;
  top: number;
  height: number;
  onOpenTask?: (id: string) => void;
}) {
  const span = (END_HOUR * 60 - START_HOUR * 60) || 1;
  const style: React.CSSProperties = {
    top: `${top + ((block.start - START_HOUR * 60) / span) * height}%`,
    height: `${Math.max(((block.end - block.start) / span) * height, 2.2)}%`,
  };

  const palette: Record<Block['kind'], string> = {
    sleep: 'bg-indigo-500/18 border-indigo-400/30 text-indigo-200',
    busy: 'bg-cyan-500/16 border-cyan-400/30 text-cyan-100',
    study: 'bg-emerald-500/14 border-emerald-400/25 text-emerald-200',
    task: 'bg-amber-500/14 border-amber-400/25 text-amber-200',
  };

  const clickable = block.kind === 'task' && block.task && onOpenTask;

  return (
    <motion.div
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: 0.02 * (block.start - START_HOUR * 60) / 60, duration: 0.25 }}
      style={style}
      title={`${block.label} · ${fmt(block.start)}–${fmt(block.end)}`}
      className={cn(
        'absolute left-1.5 right-1.5 rounded-lg border px-2 py-1 overflow-hidden',
        palette[block.kind],
        clickable && 'cursor-pointer hover:brightness-125 transition-[filter]'
      )}
      onClick={clickable ? () => onOpenTask?.(block.task!.id) : undefined}
    >
      <p className="text-[10.5px] font-medium truncate leading-tight">{block.label}</p>
      {block.end - block.start >= 75 && (
        <p className="text-[9px] opacity-60 tabular-nums leading-tight">
          {fmt(block.start)}–{fmt(block.end)}
        </p>
      )}
    </motion.div>
  );
}

function Legend() {
  const items: Array<{ kind: Block['kind']; label: string; cls: string; icon: typeof Moon }> = [
    { kind: 'sleep', label: 'Sleep', cls: 'bg-indigo-500/40', icon: Moon },
    { kind: 'busy', label: 'Class or commitment', cls: 'bg-cyan-500/40', icon: Sun },
    { kind: 'study', label: 'Planned study', cls: 'bg-emerald-500/40', icon: Sparkles },
    { kind: 'task', label: 'Task due', cls: 'bg-amber-500/40', icon: Sunrise },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-4 pt-3 border-t border-white/5">
      {items.map((i) => (
        <span key={i.kind} className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className={cn('h-2 w-2 rounded-sm', i.cls)} />
          {i.label}
        </span>
      ))}
      <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
        <span className="h-px w-3 bg-rose-400/70" />
        Now
      </span>
    </div>
  );
}

/**
 * Turn a day into a sequence of blocks.
 *
 * The interesting part is the gaps. Free time in a planner is usually a single
 * number, which hides the only thing that matters when you are deciding what to
 * do now: whether the free stretch ahead of you is long enough to actually sit
 * down. Gaps are measured, and the largest ones are filled with study time in the
 * proportions the student already chose.
 */
function buildBlocks(
  commitments: Commitment[],
  dayOfWeek: number,
  date: Date,
  allocation: Record<string, number>,
  subjectOrder: string[],
  tasks: Task[],
  studied: Record<string, number>
): Block[] {
  const dayList = dayCommitments(commitments, dayOfWeek, date);
  const busy = dayList
    .map((c) => ({
      start: toMinutes(c.startTime),
      end: toMinutes(c.endTime) || 24 * 60,
      commitment: c,
    }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);

  const out: Block[] = busy.map((b) => ({
    start: b.start,
    end: b.end,
    kind: /sleep/i.test(b.commitment.label) ? 'sleep' : 'busy',
    label: b.commitment.label,
    subject: b.commitment.subject,
    commitment: b.commitment,
  }));

  // Tasks due that day, as their own short blocks, so a paper to attempt is
  // visible on the shape of the day and not only in the list.
  const dayKey = toKey(date);
  for (const t of tasks) {
    if (t.status === 'completed' || !t.dueDate) continue;
    if (t.dueDate < dayKey) continue;
    if (t.dueDate > dayKey) continue;
    const start = t.dueTime ? toMinutes(t.dueTime) : 9 * 60;
    out.push({ start, end: start + 60, kind: 'task', label: t.title, subject: t.category, task: t });
  }

  // Gaps between everything else, and the ends of the day.
  const filled = [...out].sort((a, b) => a.start - b.start);
  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = START_HOUR * 60;
  for (const b of filled) {
    if (b.start - cursor >= MIN_STUDY_GAP) gaps.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (END_HOUR * 60 - cursor >= MIN_STUDY_GAP) gaps.push({ start: cursor, end: END_HOUR * 60 });

  // Turn each usable gap into study, respecting what has already been studied
  // that day so the picture stays honest as the day goes on.
  const remaining: Record<string, number> = { ...allocation };
  for (const [k, v] of Object.entries(studied)) {
    remaining[k] = Math.max(0, (remaining[k] ?? 0) - v / 60);
  }
  const queue = subjectOrder.filter((s) => (remaining[s] ?? 0) > 1);

  for (const gap of gaps) {
    let at = gap.start;
    // Largest first, so a two-hour free afternoon is one block rather than four
    // slices of twenty minutes.
    while (at < gap.end - MIN_STUDY_GAP && queue.length) {
      const subject = queue[0];
      const left = remaining[subject] ?? 0;
      const room = gap.end - at;
      const take = Math.min(left, room, 120);
      if (take < MIN_STUDY_GAP) {
        queue.shift();
        continue;
      }
      out.push({ start: at, end: at + take, kind: 'study', label: subject, subject });
      remaining[subject] = left - take;
      at += take;
      if ((remaining[subject] ?? 0) <= 1) queue.shift();
    }
  }

  return out.sort((a, b) => a.start - b.start);
}

/* ------------------------------------------------------------- helpers */

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Minutes past midnight, rendering 24:00 as 00:00 rather than "24:00". */
function fmt(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function toKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export { commitmentDuration };
