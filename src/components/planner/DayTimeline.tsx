import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Sunrise, Check } from 'lucide-react';
import type { Commitment, Task } from '@/types';
import { dayCommitments, commitmentDuration } from '@/stores/plannerStore';
import { cn } from '@/lib/utils';

/**
 * The day, drawn as a day.
 *
 * The first version of this answered "how much free time" in a second column of
 * numbers and was not much use. What a student actually wants at 16:00 is the shape
 * of the afternoon: where the gaps are, whether the free stretch ahead is long
 * enough to sit down for, and what to do with it.
 *
 * So free time is not a number here, it is the gaps. The commitments that define the
 * day are the frame, and each usable gap becomes study sized to that gap — with
 * breaks, because seven unbroken hours is not a plan, it is a wall.
 *
 * The hours shown are the hours that exist. Drawing 05:00 to 24:00 put an empty
 * third of the column on screen for a day that starts at 08:00 and one that ends
 * before midnight, and that dead space is most of why it looked wrong.
 */

/** A gap shorter than this is a transition between classes, not somewhere to study. */
const MIN_STUDY_GAP = 40;
/** Longest single sitting. Past this it stops being a session anyone can start. */
const MAX_STUDY_BLOCK = 90;
/** Between sittings, because the plan has to survive contact with a real evening. */
const STUDY_BREAK = 15;
const PX_PER_HOUR = 34;

interface Block {
  start: number;
  end: number;
  kind: 'sleep' | 'busy' | 'study' | 'task';
  label: string;
  /** For study: how much of it is already done, so a plan and a record differ. */
  done?: boolean;
}

export interface DayTimelineProps {
  commitments: Commitment[];
  /** The weekday being shown, 0 = Sunday. */
  dayOfWeek: number;
  date: Date;
  /** Study seconds per subject, for the selected day. */
  studied: Record<string, number>;
  /** Study minutes per subject, from the intensity split. */
  allocation: Record<string, number>;
  tasks: Task[];
  subjectOrder: string[];
}

export function DayTimeline({
  commitments,
  dayOfWeek,
  date,
  studied,
  allocation,
  tasks,
  subjectOrder,
}: DayTimelineProps) {
  const { blocks, fromHour, toHour, studyTotal, studyDone } = useMemo(
    () => buildDay(commitments, dayOfWeek, date, allocation, subjectOrder, tasks, studied),
    [commitments, dayOfWeek, date, allocation, subjectOrder, tasks, studied]
  );

  const now = new Date();
  const isToday = isSameDay(date, now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const span = (toHour - fromHour) * 60 || 1;
  const height = (toHour - fromHour) * PX_PER_HOUR;

  const topPct = (m: number) => ((m - fromHour * 60) / span) * 100;
  const heightPct = (m: number) => (m / span) * 100;

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#060f1c]/50 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-4">
        <h3 className="text-sm font-semibold text-white">The day</h3>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] tabular-nums">
          <span className="text-slate-500">
            {new Date(date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </span>
          <span className="text-slate-400">
            <span className="text-emerald-300">{fmtBlock(studyDone)}</span>
            {studyDone > 0 && studyTotal > studyDone ? (
              <span className="text-slate-600"> done of {fmtBlock(studyTotal)} planned</span>
            ) : (
              <span className="text-slate-600"> planned</span>
            )}
          </span>
        </div>
      </div>

      <div className="flex gap-2.5">
        {/* Hour gutter, right-aligned so the labels line up with the gridlines. */}
        <div className="shrink-0 text-[10px] text-slate-600 tabular-nums" style={{ height }}>
          {Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i).map((h) => (
            <div key={h} className="relative" style={{ height: PX_PER_HOUR }}>
              <span className="absolute -top-1.5 right-0">
                {h % 2 === 0 ? `${String(h).padStart(2, '0')}` : ''}
              </span>
            </div>
          ))}
        </div>

        <div className="relative flex-1 rounded-xl bg-white/[0.015] border border-white/5 overflow-hidden"
             style={{ height }}>
          {/* Hour lines, drawn rather than implied: without them the blocks have no
              scale and every gap looks the same size. */}
          {Array.from({ length: toHour - fromHour }, (_, i) => (
            <div
              key={i}
              className="absolute left-0 right-0 border-t border-white/[0.04]"
              style={{ top: (i / (toHour - fromHour)) * height }}
            />
          ))}

          {blocks.map((b, i) => (
            <BlockRow key={`${b.kind}-${b.start}-${i}`} block={b} topPct={topPct} heightPct={heightPct} />
          ))}

          {isToday && nowMinutes > fromHour * 60 && nowMinutes < toHour * 60 && (
            <div
              className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
              /* The unit matters: `topPct` returns a percentage number, and React
                 writes a bare number as px. As px, 95.45 became 95px down a 374px
                 column, so the live line sat at four in the morning while the badge
                 beside it read 11:30. */
              style={{ top: `${topPct(nowMinutes)}%` }}
            >
              <span className="h-2 w-2 rounded-full bg-rose-400 -ml-1 shrink-0" />
              <span className="h-px flex-1 bg-rose-400/70" />
              <span className="text-[10px] text-rose-300/90 tabular-nums pl-1.5 pr-1 bg-[#060f1c]">
                {fmtClock(nowMinutes)}
              </span>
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
  topPct,
  heightPct,
}: {
  block: Block;
  topPct: (m: number) => number;
  heightPct: (m: number) => number;
}) {
  // A short block still needs to be clickable, so it gets a floor rather than
  // becoming a sliver nobody can aim at.
  const top = topPct(block.start);
  const raw = heightPct(block.end - block.start);
  const height = Math.max(raw, 1.6);

  const palette: Record<Block['kind'], string> = {
    sleep: 'bg-indigo-500/14 border-indigo-400/25 text-indigo-200/90',
    busy: 'bg-cyan-500/14 border-cyan-400/30 text-cyan-100',
    study: 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200/90',
    task: 'bg-amber-500/14 border-amber-400/30 text-amber-200',
  };

  return (
    <motion.div
      initial={{ opacity: 0, scaleX: 0.97 }}
      animate={{ opacity: 1, scaleX: 1 }}
      transition={{ delay: Math.min(0.2, top / 400), duration: 0.2, ease: 'easeOut' }}
      style={{ top: `${top}%`, height: `${height}%` }}
      title={`${block.label} · ${fmtClock(block.start)}–${fmtClock(block.end)}`}
      className={cn(
        'absolute left-1 right-1 rounded-md border px-1.5 py-0.5 overflow-hidden',
        palette[block.kind],
        block.done && 'opacity-55'
      )}
    >
      <div className="flex items-center gap-1 min-w-0">
        {block.done && <Check className="h-2.5 w-2.5 shrink-0" />}
        <p className="text-[10px] font-medium truncate leading-tight">{block.label}</p>
      </div>
      {block.end - block.start >= 60 && (
        <p className="text-[10px] opacity-55 tabular-nums leading-tight">
          {fmtClock(block.start)}–{fmtClock(block.end)}
        </p>
      )}
    </motion.div>
  );
}

function Legend() {
  const items: Array<{ cls: string; label: string }> = [
    { cls: 'bg-cyan-500/60', label: 'Class or commitment' },
    { cls: 'bg-emerald-500/60', label: 'Planned study' },
    { cls: 'bg-amber-500/60', label: 'Task due' },
    { cls: 'bg-indigo-500/60', label: 'Sleep' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-4 pt-3 border-t border-white/5">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className={cn('h-2 w-2 rounded-sm', i.cls)} />
          {i.label}
        </span>
      ))}
      <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
        <span className="h-px w-3 bg-rose-400/70" />
        Now
      </span>
      <span className="ml-auto flex items-center gap-1 text-[10px] text-slate-600">
        <Sunrise className="h-3 w-3" />
        Gaps between classes are where study fits.
      </span>
    </div>
  );
}

/**
 * Turn a day into a sequence of blocks, and report the hours worth drawing.
 *
 * `fromHour` and `toHour` come from the day itself rather than being constants.
 * A timetable that starts at 14:30 and ends at 19:00 should draw fourteen hours, not
 * nineteen, and the first draft drew all nineteen and filled a third of the column
 * with nothing.
 */
function buildDay(
  commitments: Commitment[],
  dayOfWeek: number,
  date: Date,
  allocation: Record<string, number>,
  subjectOrder: string[],
  tasks: Task[],
  studied: Record<string, number>
): {
  blocks: Block[];
  fromHour: number;
  toHour: number;
  studyTotal: number;
  studyDone: number;
} {
  const dayList = dayCommitments(commitments, dayOfWeek, date);

  const fixed = dayList
    .map((c) => ({
      start: toMinutes(c.startTime),
      end: toMinutes(c.endTime) || 24 * 60,
      commitment: c,
    }))
    .filter((b) => b.end > b.start)
    .map<Block>((b) => ({
      start: b.start,
      end: b.end,
      kind: /sleep/i.test(b.commitment.label) ? 'sleep' : 'busy',
      label: b.commitment.label,
    }));

  // A task due that day gets its own marked slot, so a paper to attempt is visible
  // on the shape of the day and not only in the list.
  const key = toKey(date);
  for (const t of tasks) {
    if (t.status === 'completed' || t.dueDate !== key) continue;
    const start = t.dueTime ? toMinutes(t.dueTime) : 9 * 60;
    fixed.push({ start, end: start + 60, kind: 'task', label: t.title });
  }

  const all = [...fixed].sort((a, b) => a.start - b.start);

  // The hours worth drawing: the day's own span, padded by a little air, and never
  // less than a working day.
  //
  // A Sunday with one morning class and a sleep block used to end the drawing at
  // noon, so the student's whole afternoon and evening were simply not there — the
  // chart looked empty rather than early, and there was nowhere to see the study
  // the plan was asking for. The floor is 08:00 to 20:00; anything scheduled
  // outside it still stretches the window.
  const DAY_FLOOR_MIN = 8 * 60;
  const DAY_CEIL_MIN = 20 * 60;
  const STUDY_FROM_MIN = 6 * 60;
  const STUDY_TO_MIN = 23 * 60;
  const earliest = all.length ? Math.min(...all.map((b) => b.start)) : DAY_FLOOR_MIN;
  const latest = all.length ? Math.max(...all.map((b) => b.end)) : DAY_CEIL_MIN;
  const fromHour = Math.max(0, Math.min(Math.floor(earliest / 60) - 1, DAY_FLOOR_MIN / 60));
  const toHour = Math.min(24, Math.max(Math.ceil(latest / 60) + 1, DAY_CEIL_MIN / 60));

  // Gaps are the point. Everything not already committed is a candidate.
  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = fromHour * 60;
  for (const b of all) {
    if (b.start - cursor >= MIN_STUDY_GAP) gaps.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (toHour * 60 - cursor >= MIN_STUDY_GAP) gaps.push({ start: cursor, end: toHour * 60 });

  // What is still owed, in the order the student chose. Already-done time is
  // subtracted so the plan shrinks as the day is used rather than being redrawn.
  const remaining: Record<string, number> = { ...allocation };
  let studyDone = 0;
  for (const [subject, seconds] of Object.entries(studied)) {
    const minutes = seconds / 60;
    if (minutes <= 0) continue;
    studyDone += minutes;
    if (subject in remaining) {
      remaining[subject] = Math.max(0, remaining[subject] - minutes);
    }
  }

  const queue = subjectOrder.filter((s) => (remaining[s] ?? 0) >= 1);
  const study: Block[] = [];
  let studyTotal = 0;

  /**
   * A plan may only use waking hours.
   *
   * Gaps are every minute not already committed, which included the hour between
   * midnight and the sleep block — so the day opened with a "Combined Maths
   * 01:00–02:00" block flush against the top of the chart, and the plan counted
   * it. Free time and study time are not the same thing.
   */
  for (const raw of gaps) {
    const gap = { start: Math.max(raw.start, STUDY_FROM_MIN), end: Math.min(raw.end, STUDY_TO_MIN) };
    if (gap.end - gap.start < MIN_STUDY_GAP) continue;
    let at = gap.start;
    while (at < gap.end - MIN_STUDY_GAP && queue.length) {
      const subject = queue[0];
      const owed = remaining[subject] ?? 0;
      const room = gap.end - at;
      const take = Math.min(owed, room, MAX_STUDY_BLOCK);
      if (take < MIN_STUDY_GAP) {
        queue.shift();
        continue;
      }
      study.push({ start: at, end: at + take, kind: 'study', label: subject });
      studyTotal += take;
      remaining[subject] = owed - take;
      at += take;
      if ((remaining[subject] ?? 0) < 1) queue.shift();
      // A break between sittings. Without it a free afternoon becomes one long
      // block that nobody is going to actually sit down for.
      if (at < gap.end - MIN_STUDY_GAP) at += STUDY_BREAK;
    }
  }

  return {
    blocks: [...all, ...study].sort((a, b) => a.start - b.start),
    fromHour,
    toHour,
    studyTotal,
    studyDone: Math.min(studyDone, Math.max(studyTotal, studyDone)),
  };
}

/* ------------------------------------------------------------- helpers */

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Minutes past midnight, rendering 24:00 as 00:00 rather than "24:00". */
function fmtClock(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** A duration, as hours and minutes only when the hours are worth saying. */
function fmtBlock(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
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
