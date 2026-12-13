import { create } from 'zustand';
import { appToday } from '@/lib/today';
import { persist } from 'zustand/middleware';
import type { Commitment, StudyReminder } from '@/types';
import { seedCommitments } from '@/lib/seedTimetable';

/**
 * Study Planner state.
 *
 * The user (an A/L maths-stream student) logs the recurring blocks that occupy
 * their week — school, tuition classes, sleep — and the planner derives how much
 * free time remains, then splits it across their subjects (weak subjects get a
 * bigger share). Studied time is read from `focusStore.studyAnalytics` so the
 * planner and Focus Mode stay in sync.
 */

/** Subjects must match focusStore's names so analytics join cleanly. */
export const PLANNER_SUBJECTS = [
  'Combined Maths',
  'AL Physics',
  'AL Chemistry',
  'General English',
] as const;

export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const FULL_DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Portion of free time actually allocated to study (the rest is meals/rest/buffer). */
const DEFAULT_STUDY_RATIO = 0.8;

/** Weak subjects are weighted double. */
const WEAK_WEIGHT = 2;

interface PlannerState {
  commitments: Commitment[];
  reminders: StudyReminder[];
  enabledSubjects: string[];
  weakSubjects: string[];
  studyRatio: number;
  onboarded: boolean;

  addCommitment: (c: Omit<Commitment, 'id'>) => void;
  updateCommitment: (id: string, updates: Partial<Commitment>) => void;
  removeCommitment: (id: string) => void;

  addReminder: (r: Omit<StudyReminder, 'id'>) => void;
  removeReminder: (id: string) => void;
  markReminderFired: (id: string, dateKey: string) => void;

  toggleSubject: (subject: string) => void;
  toggleWeak: (subject: string) => void;
  setStudyRatio: (ratio: number) => void;
  setOnboarded: (v: boolean) => void;

  /** Load the student's real timetable. Only offered on an empty planner. */
  seedTimetable: () => void;
  /** Weeks the student is on an off-week for a fortnightly class. */
  toggleOffThisWeek: (id: string) => void;
}

const genId = () => `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export const usePlannerStore = create<PlannerState>()(
  persist(
    (set) => ({
      commitments: [],
      reminders: [],
      enabledSubjects: ['Combined Maths', 'AL Physics', 'AL Chemistry'],
      weakSubjects: [],
      studyRatio: DEFAULT_STUDY_RATIO,
      onboarded: false,

      addCommitment: (c) => set((s) => ({ commitments: [...s.commitments, { ...c, id: genId() }] })),
      updateCommitment: (id, updates) => set((s) => ({
        commitments: s.commitments.map((c) => (c.id === id ? { ...c, ...updates } : c)),
      })),
      removeCommitment: (id) => set((s) => ({ commitments: s.commitments.filter((c) => c.id !== id) })),

      addReminder: (r) => set((s) => ({ reminders: [...s.reminders, { ...r, id: genId() }] })),
      removeReminder: (id) => set((s) => ({ reminders: s.reminders.filter((r) => r.id !== id) })),
      markReminderFired: (id, dateKey) => set((s) => ({
        reminders: s.reminders.map((r) => (r.id === id ? { ...r, lastFiredDate: dateKey } : r)),
      })),

      toggleSubject: (subject) => set((s) => {
        const on = s.enabledSubjects.includes(subject);
        return {
          enabledSubjects: on
            ? s.enabledSubjects.filter((x) => x !== subject)
            : [...s.enabledSubjects, subject],
          weakSubjects: on ? s.weakSubjects.filter((x) => x !== subject) : s.weakSubjects,
        };
      }),

      toggleWeak: (subject) => set((s) => {
        const weak = s.weakSubjects.includes(subject);
        return { weakSubjects: weak ? s.weakSubjects.filter((x) => x !== subject) : [...s.weakSubjects, subject] };
      }),

      setStudyRatio: (ratio) => set({ studyRatio: Math.min(1, Math.max(0.1, ratio)) }),
      setOnboarded: (v) => set({ onboarded: v }),

      /**
       * Load the student's real timetable.
       *
       * Additive, not all-or-nothing: only blocks whose label is not already
       * present are added, so this is safe to offer on a planner that already has
       * commitments and never overwrites something edited by hand.
       */
      seedTimetable: () =>
        set((s) => {
          // Merge whenever there is anything to merge into.
          //
          // This used to require `onboarded`, so a student who dismissed the setup
          // guide, added a class by hand and then pressed "Add N classes you are
          // missing" had every hand-added commitment replaced — directly against the
          // promise printed on the button, that nothing edited by hand is
          // overwritten. Onboarding is a hint about what to show, not a licence to
          // delete.
          if (s.commitments.length > 0) {
            const have = new Set(s.commitments.map((c) => c.label.trim().toLowerCase()));
            const additions = seedCommitments(genId).filter(
              (c) => !have.has(c.label.trim().toLowerCase())
            );
            if (additions.length === 0) return { onboarded: true };
            return { commitments: [...s.commitments, ...additions], onboarded: true };
          }
          return { commitments: seedCommitments(genId), onboarded: true };
        }),

      toggleOffThisWeek: (id) =>
        set((s) => ({
          commitments: s.commitments.map((c) =>
            c.id === id
              ? {
                  ...c,
                  offThisWeek: !c.offThisWeek,
                  // Which week the skip is for. Without it the flag never expired,
                  // so one break became every week while the rest of the week's free
                  // time still counted the class as busy.
                  offWeekKey: !c.offThisWeek ? weekKeyOf(new Date()) : undefined,
                }
              : c
          ),
        })),
    }),
    { name: 'thetodo-planner-storage' }
  )
);

/* ── Derived helpers (pure) ─────────────────────────────────────────────── */

/** Monday-based week index, so "week 0" is stable across years for a given anchor. */
function mondayOf(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const shift = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - shift);
  return d;
}

/** Whole weeks between two dates, counted from a Monday boundary. */
function weeksBetween(from: Date, to: Date): number {
  return Math.round((mondayOf(to).getTime() - mondayOf(from).getTime()) / (7 * 24 * 3600 * 1000));
}

/**
 * Is a commitment active on a given date?
 *
 * A fortnightly class is on for the week containing its anchor and every second
 * week after. `offThisWeek` is a deliberate one-week override, because the
 * student often knows this week is the break before the anchor is reached.
 * Anything without a cadence is weekly, which is what all pre-existing saved
 * data means.
 */

/**
 * The Monday of the week a date falls in, as YYYY-MM-DD.
 *
 * A week is how a timetable is read ("off this week", "every other week"), so the
 * comparisons are made in weeks rather than in days.
 */
export function weekKeyOf(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  // getDay() is 0 for Sunday, which belongs to the week that began six days earlier.
  const backToMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - backToMonday);
  return toDateKey(d);
}

/** Legacy rows carry the flag without a week; they mean the current week. */
function offWeekKey(c: Commitment): string | null {
  if (c.offWeekKey) return c.offWeekKey;
  return c.offThisWeek ? weekKeyOf(new Date()) : null;
}

export function isCommitmentActiveOn(c: Commitment, date: Date): boolean {
  // "Not this week" means the week it was marked in: every day of that week, and no
  // other. It used to apply only when the queried date happened to be *today*, so
  // the timetable hid the class today and still counted it as busy on the rest of
  // the week's days.
  if (c.offThisWeek && offWeekKey(c) === weekKeyOf(date)) return false;
  if (c.cadence !== 'fortnightly') return true;
  if (!c.anchorDate) return true; // no anchor yet: assume the current week is on
  const anchor = new Date(`${c.anchorDate}T00:00:00`);
  if (Number.isNaN(anchor.getTime())) return true;
  const delta = weeksBetween(anchor, date);
  return ((delta % 2) + 2) % 2 === 0;
}

export function toDateKey(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Duration in minutes; handles overnight blocks (end before start → wraps past midnight).
 *
 * Two degenerate cases are answered rather than arithmetic'd away. A block whose
 * end equals its start lasts zero minutes, not twenty-four hours: 08:00–08:00 used
 * to consume the entire day. A block that ends before it starts only wraps when
 * that is plausible — 22:00→02:00 is four hours, but 10:00→09:00 is a typo, and
 * reading it as 23 hours made the whole day look full.
 */
export function commitmentDuration(c: { startTime: string; endTime: string }): number {
  const start = toMinutes(c.startTime);
  const end = toMinutes(c.endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  if (end === start) return 0;
  const dur = end > start ? end - start : end + 24 * 60 - start;
  // Overnight has to actually look overnight: starting in the evening and ending
  // in the small hours. Anything else is treated as the shorter of the two readings.
  if (end < start) {
    const overnight = end + 24 * 60 - start;
    return overnight >= 18 * 60 ? Math.max(0, 24 * 60 - overnight) : overnight;
  }
  return dur;
}

/** Commitments for a weekday, optionally filtered by whether they fall in this week. */
export function dayCommitments(
  commitments: Commitment[],
  dayOfWeek: number,
  date?: Date
): Commitment[] {
  return commitments.filter(
    (c) => c.days.includes(dayOfWeek) && (!date || isCommitmentActiveOn(c, date))
  );
}

/**
 * Free minutes in a day = 1440 − everything occupied that day.
 *
 * Occupied time is the *union* of the blocks, not their sum. School 07:30–13:30 and
 * tuition 12:00–14:00 overlap by ninety minutes, and adding the two durations
 * counted that overlap twice — the day then reported 960 free minutes instead of
 * 1,050, and the study budget built on it was understated by the same amount.
 */
export function freeMinutesForDay(
  commitments: Commitment[],
  dayOfWeek: number,
  date?: Date
): number {
  const spans: Array<[number, number]> = [];
  for (const c of dayCommitments(commitments, dayOfWeek, date)) {
    const start = toMinutes(c.startTime);
    const dur = commitmentDuration(c);
    if (dur <= 0) continue;
    const end = start + dur;
    // A block that runs past midnight occupies the small hours of the same day too,
    // so it is clipped at the day's edge rather than counted into tomorrow.
    spans.push([Math.max(0, start), Math.min(24 * 60, end)]);
  }

  spans.sort((a, b) => a[0] - b[0]);
  let used = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [s, e] of spans) {
    if (e <= s) continue;
    if (curStart < 0) {
      curStart = s;
      curEnd = e;
    } else if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      used += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  if (curStart >= 0) used += curEnd - curStart;

  return Math.max(0, 24 * 60 - used);
}

export interface SubjectAllocation {
  name: string;
  weight: number;
  minutes: number;
}

/**
 * Split the day's study budget across enabled subjects.
 *
 * The budget is the free time multiplied by the study intensity, and it is the
 * one number the whole planner is built around: it is today's goal, it is what
 * the progress bar measures against, and it is what the per-subject minutes add
 * up to. Keeping it derived rather than typed in is deliberate — a manual goal
 * box sat next to this and always disagreed with the bar below it, because the
 * two were computed from different things.
 *
 * Base split is equal; weak subjects take a double share.
 */
/**
 * The day's study budget, with a ceiling that a human could actually keep.
 *
 * Free time with no commitments at all is 1,440 minutes, and 80% of that is a
 * 19-hour study goal — a target that is not ambitious, it is simply wrong, and it
 * makes every real day look like a failure. Twelve hours is already beyond
 * sustainable; the cap is there so an empty timetable reads as "plan your week"
 * rather than as a punishment.
 */
export function studyBudget(freeMin: number, studyRatio: number): number {
  const raw = Math.round(Math.max(0, freeMin) * studyRatio);
  return Math.max(0, Math.min(raw, 12 * 60));
}

export function allocateSubjects(
  freeMin: number,
  enabled: string[],
  weak: string[],
  studyRatio: number
): SubjectAllocation[] {
  const budget = studyBudget(freeMin, studyRatio);
  const weights = enabled.map((s) => (weak.includes(s) ? WEAK_WEIGHT : 1));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return enabled.map((name, i) => ({
    name,
    weight: weights[i],
    minutes: Math.round((budget * weights[i]) / total),
  }));
}

/** Format minutes as "Xh Ym" (or "Ym" under an hour). */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  if (r === 0) return `${h}h`;
  return `${h}h ${r}m`;
}

/**
 * Today, in the timezone the tuition calendar uses.
 *
 * The same answer `dayKey()` gives, and the same answer `todayISO()` gives. They
 * used to be three separate functions each reading the machine's clock, which is
 * how the planner and the engine end up disagreeing about which day a class is on.
 * One of them is now the definition and the other two defer to it.
 */
export function todayKey(): string {
  return appToday();
}
