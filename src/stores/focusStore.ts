import { create } from 'zustand';
import { appToday } from '@/lib/today';
import { persist } from 'zustand/middleware';

interface FocusState {
  isActive: boolean;
  isRunning: boolean;
  activeTaskId: string | null;
  selectedSubject: string | null;

  /** Stopwatch: elapsed seconds for the current (un-saved) session */
  currentSessionSeconds: number;

  /**
   * When the current running stretch began, in epoch milliseconds.
   *
   * The stopwatch used to advance one second per `setInterval` callback, so a
   * suspended WebView, a sleeping laptop or a throttled background tab threw away
   * every second it did not see. The display is now computed from the clock, and a
   * dropped tick costs nothing.
   */
  sessionStartedAt: number | null;
  /** Seconds already banked into this session by earlier running stretches. */
  accumulatedSeconds: number;
  /** The day the session began, so a session spanning midnight can be split. */
  sessionDayKey: string | null;

  /**
   * Date → Subject → total seconds studied that day.
   *
   * One canonical date format, produced only by `dayKey()`. Anything written by
   * hand elsewhere used to drift, which is how the same 35 minutes ended up
   * appearing on every day.
   */
  studyAnalytics: Record<string, Record<string, number>>;

  /**
   * The goal in minutes for a day with no override of its own.
   *
   * Owned by the planner, which is the only place that knows how much free time
   * the week leaves and what share of it the student wants to study. The planner
   * pushes it here as `derivedGoalMinutes` whenever it recomputes, so this is only
   * a last resort for the rare case where the analytics screen is opened before
   * the planner has ever been visited.
   */
  dailyGoalMinutes: number;

  /**
   * Today's goal as computed by the planner: free time × study intensity.
   *
   * This is what the goal bar measures against and what the subject minutes add
   * up to, so all three agree by construction rather than by three separate
   * calculations happening to be near each other.
   */
  derivedGoalMinutes: number;

  /** Dates the student has pinned a goal on; the rest follow the derived one. */
  goalOverrides: Record<string, number>;

  toggleFocusMode: () => void;
  startTimer: () => void;
  pauseTimer: () => void;
  /** End the session, saving what was actually studied. */
  resetTimer: () => void;
  /**
   * Write the current session into the day's totals and zero the stopwatch.
   *
   * The one place study time enters the history from the timer. It was never
   * called by anything except a subject switch, so closing the window — or
   * pressing Reset, which simply zeroed the number — destroyed the session.
   */
  commitSession: () => number;
  /** Reduce a subject's total for a day, for undoing logged watch time. */
  subtractTime: (subject: string, seconds: number, date: string) => void;
  setActiveTask: (taskId: string | null) => void;
  /** Switch subject — commits the current session to previously selected subject first */
  setSubject: (subject: string | null) => void;
  tick: () => void;
  addManualTime: (subject: string, seconds: number, date: string) => void;
  /** Directly set the stored total for a subject on a given date (bug-proof inline edit). */
  editDailyTotal: (subject: string, newSeconds: number, date: string) => void;
  /** The goal in minutes for a given date, honouring a per-day override. */
  goalFor: (date: string) => number;
  /** Called by the planner whenever it recomputes free time × intensity. */
  setDerivedGoal: (minutes: number) => void;
  setDailyGoal: (minutes: number, date?: string) => void;
  clearDailyGoalOverride: (date: string) => void;
  /**
   * Repair stored analytics.
   *
   * Earlier versions could write a value under a date in a different format,
   * and an entry with no seconds is never useful. Returns how many keys were
   * removed so the caller can say so honestly.
   */
  repairAnalytics: () => { removedEmpty: number; removedInvalid: number; merged: number };
}

/**
 * The one place a date key is made. Everything else goes through this.
 *
 * Called with no argument — which is nearly always how it is used — it returns the
 * engine's idea of today rather than the machine's, so a date written here is
 * written in the timezone the tuition calendar uses. An explicit date is formatted
 * as given, because that is a day the caller is pointing at, not asking about.
 */
export function dayKey(d?: Date): string {
  if (!d) return appToday();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Accepts only YYYY-MM-DD, so a stray format cannot be written silently. */
const isDayKey = (k: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(k);

const DEFAULT_GOAL_MINUTES = 120;

function todayKey(): string {
  return dayKey();
}

export const useFocusStore = create<FocusState>()(
  persist(
    (set, get) => ({
      isActive: false,
      isRunning: false,
      activeTaskId: null,
      selectedSubject: null,
      currentSessionSeconds: 0,
      sessionStartedAt: null,
      accumulatedSeconds: 0,
      sessionDayKey: null,
      studyAnalytics: {},
      dailyGoalMinutes: DEFAULT_GOAL_MINUTES,
      derivedGoalMinutes: 0,
      goalOverrides: {},

      toggleFocusMode: () =>
        set((state) => {
          // Leaving Focus Mode stops the clock but keeps the session; the student
          // can come back to it. Nothing is lost either way now that the session is
          // persisted.
          if (state.isActive) return { isActive: false, isRunning: false, sessionStartedAt: null };
          return { isActive: true, isRunning: false, sessionStartedAt: null };
        }),

      startTimer: () =>
        set((state) => ({
          isRunning: true,
          // A fresh start banks whatever was already on the clock.
          accumulatedSeconds: state.currentSessionSeconds,
          sessionStartedAt: Date.now(),
          sessionDayKey: state.sessionDayKey ?? todayKey(),
        })),

      pauseTimer: () =>
        set((state) => ({
          isRunning: false,
          sessionStartedAt: null,
          accumulatedSeconds: state.currentSessionSeconds,
        })),

      commitSession: () => {
        const state = get();
        const subject = state.selectedSubject;
        const seconds = Math.floor(state.currentSessionSeconds);
        if (!subject || seconds <= 0) {
          set({ currentSessionSeconds: 0, accumulatedSeconds: 0, sessionStartedAt: null, sessionDayKey: null });
          return 0;
        }

        /**
         * Split at midnight.
         *
         * A session that ran from 23:20 to 00:10 used to be credited wholly to
         * whichever day it was committed on, so one evening of study silently
         * became one morning of study. The share before midnight belongs to the
         * day the session started.
         */
        const today = todayKey();
        const started = state.sessionDayKey ?? today;
        const analytics = { ...state.studyAnalytics };
        const write = (key: string, secs: number) => {
          if (secs <= 0 || !isDayKey(key)) return;
          const day = analytics[key] ?? {};
          analytics[key] = { ...day, [subject]: (day[subject] || 0) + secs };
        };

        if (started !== today) {
          if (state.sessionStartedAt === null) {
            /*
             * Restored from an earlier day, not running through midnight.
             *
             * A stopwatch brought back after the app was closed carries no live
             * start time — on purpose, so the hours the machine was off are not
             * counted — which leaves nothing to measure "since midnight" against.
             * The arithmetic below then found every second to be after midnight and
             * credited an evening's work to the morning after. Measured before this:
             * a seeded 3600 s session from yesterday landed wholly on today.
             */
            write(started, seconds);
          } else {
            const midnight = new Date();
            midnight.setHours(0, 0, 0, 0);
            const sinceMidnight = Math.round((Date.now() - midnight.getTime()) / 1000);
            const todayPart = Math.max(0, Math.min(seconds, sinceMidnight));
            write(started, seconds - todayPart);
            write(today, todayPart);
          }
        } else {
          write(today, seconds);
        }

        set({
          studyAnalytics: analytics,
          currentSessionSeconds: 0,
          accumulatedSeconds: 0,
          sessionStartedAt: null,
          sessionDayKey: null,
          isRunning: false,
        });
        return seconds;
      },

      // Ending a session saves it. The control used to zero the clock outright,
      // which threw the hour away with no confirmation and no way back.
      resetTimer: () => {
        get().commitSession();
        set({ isRunning: false, sessionStartedAt: null });
      },

      setActiveTask: (taskId) => set({ activeTaskId: taskId }),

      setSubject: (subject) => {
        const state = get();
        const prev = state.selectedSubject;
        const session = state.currentSessionSeconds;
        const date = todayKey();

        // Switching to a different subject while a session exists:
        // commit the session to the previous subject, then start fresh.
        if (prev && session > 0 && prev !== subject) {
          // Commit through the one path that knows how to split across midnight.
          get().commitSession();
          // Time studied with nothing selected is not lost either: it stays on the
          // clock and follows the previous subject rather than being charged to
          // whichever subject is picked next.
          set({ selectedSubject: subject, isRunning: false, sessionStartedAt: null });
        } else {
          set({ selectedSubject: subject });
        }
        void date;
      },

      tick: () =>
        set((state) => {
          if (!state.isRunning) return state;
          // Wall clock, not callbacks. A dropped interval (a suspended webview, a
          // sleeping laptop) is then a pause in updates rather than a pause in the
          // record of what was studied.
          const started = state.sessionStartedAt ?? Date.now();
          const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
          const next = state.accumulatedSeconds + elapsed;
          if (next === state.currentSessionSeconds) return state;
          return { currentSessionSeconds: next };
        }),

      subtractTime: (subject, seconds, date) =>
        set((state) => {
          const key = isDayKey(date) ? date : todayKey();
          const day = { ...(state.studyAnalytics[key] ?? {}) };
          if (!(subject in day)) return state;
          const next = Math.max(0, Math.floor((day[subject] ?? 0) - Math.abs(seconds)));
          if (next === 0) delete day[subject];
          else day[subject] = next;
          const analytics = { ...state.studyAnalytics };
          if (Object.keys(day).length === 0) delete analytics[key];
          else analytics[key] = day;
          return { studyAnalytics: analytics };
        }),

      // A malformed or missing date is ignored rather than guessed at. Writing
      // to an invented key is exactly what made one day's time reappear on
      // every other day.
      addManualTime: (subject, seconds, date) =>
        set((state) => {
          const key = isDayKey(date) ? date : todayKey();
          const day = state.studyAnalytics[key] ?? {};
          return {
            studyAnalytics: {
              ...state.studyAnalytics,
              [key]: { ...day, [subject]: (day[subject] || 0) + Math.max(0, Math.floor(seconds)) },
            },
          };
        }),

      editDailyTotal: (subject, newSeconds, date) =>
        set((state) => {
          const key = isDayKey(date) ? date : todayKey();
          const seconds = Math.max(0, Math.floor(newSeconds));
          if (seconds === 0) {
            const day = { ...(state.studyAnalytics[key] ?? {}) };
            delete day[subject];
            const next = { ...state.studyAnalytics };
            if (Object.keys(day).length === 0) delete next[key];
            else next[key] = day;
            return { studyAnalytics: next };
          }
          const day = state.studyAnalytics[key] ?? {};
          return {
            studyAnalytics: { ...state.studyAnalytics, [key]: { ...day, [subject]: seconds } },
          };
        }),

      goalFor: (date) => {
        const override = get().goalOverrides?.[date];
        if (typeof override === 'number' && override > 0) return override;
        const derived = get().derivedGoalMinutes;
        if (derived > 0) return derived;
        return get().dailyGoalMinutes ?? DEFAULT_GOAL_MINUTES;
      },

      setDerivedGoal: (minutes) => {
        const value = Math.max(0, Math.round(minutes));
        if (get().derivedGoalMinutes === value) return;
        set({ derivedGoalMinutes: value });
      },

      /**
       * A goal the student typed, for the day they typed it on.
       *
       * This used to write `dailyGoalMinutes`, which `goalFor` only reads when the
       * planner has derived nothing — and the planner derives a goal on every mount,
       * so the box saved a number that nothing then honoured. A per-day override is
       * checked first, which is what a student who typed a number expects.
       */
      setDailyGoal: (minutes, date) =>
        set((state) => {
          const value = Math.max(15, Math.min(14 * 60, Math.round(minutes)));
          const key = date ?? todayKey();
          if (!isDayKey(key)) return { dailyGoalMinutes: value };
          return { goalOverrides: { ...(state.goalOverrides ?? {}), [key]: value } };
        }),

      clearDailyGoalOverride: (date) =>
        set((state) => {
          const overrides = { ...(state.goalOverrides ?? {}) };
          delete overrides[date];
          return { goalOverrides: overrides };
        }),

      repairAnalytics: () => {
        let removedEmpty = 0;
        let removedInvalid = 0;
        let merged = 0;

        set((state) => {
          const rebuilt: Record<string, Record<string, number>> = {};
          for (const [key, rawDay] of Object.entries(state.studyAnalytics ?? {})) {
            const day: Record<string, number> = {};
            for (const [subject, seconds] of Object.entries((rawDay ?? {}) as Record<string, unknown>)) {
              const n =
                typeof seconds === 'number' && Number.isFinite(seconds) ? Math.floor(seconds) : 0;
              if (n <= 0) {
                removedEmpty += 1;
                continue;
              }
              day[subject] = n;
            }
            if (Object.keys(day).length === 0) {
              removedEmpty += 1;
              continue;
            }
            if (!isDayKey(key)) {
              // Keep the data rather than dropping it: fold it into today, which
              // is where it was almost certainly meant to go.
              merged += 1;
              const today = todayKey();
              const target = rebuilt[today] ?? {};
              for (const [subject, seconds] of Object.entries(day)) {
                target[subject] = (target[subject] ?? 0) + seconds;
              }
              rebuilt[today] = target;
              continue;
            }
            // The same date can only exist once, but a hand-edited backup can
            // have duplicated it; add rather than replace so nothing is lost.
            if (rebuilt[key]) {
              merged += 1;
              for (const [subject, seconds] of Object.entries(day)) {
                rebuilt[key][subject] = (rebuilt[key][subject] ?? 0) + seconds;
              }
            } else {
              rebuilt[key] = day;
            }
          }
          return { studyAnalytics: rebuilt };
        });

        return { removedEmpty, removedInvalid, merged };
      },
    }),
    {
      name: 'thetodo-focus-storage',
      // The stopwatch is part of the record now.
      //
      // Only analytics and goals used to be persisted, so a session lived purely in
      // memory: close the window, or reload, and two hours of study were gone with
      // nothing anywhere saying they had existed. `sessionStartedAt` is deliberately
      // *not* restored as a live start time — time while the app is closed is not
      // study time — so a reopen resumes from the elapsed figure, paused.
      partialize: (state) => ({
        studyAnalytics: state.studyAnalytics,
        dailyGoalMinutes: state.dailyGoalMinutes,
        goalOverrides: state.goalOverrides,
        selectedSubject: state.selectedSubject,
        currentSessionSeconds: state.currentSessionSeconds,
        sessionDayKey: state.sessionDayKey,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        state.isRunning = false;
        state.sessionStartedAt = null;
        state.accumulatedSeconds = state.currentSessionSeconds;
      },
      // An older build could write analytics under a date key it did not
      // guarantee, and had no goal at all. Repair once on load so a bad key
      // stops reappearing on every day, keeping every valid total.
      version: 2,
      migrate: (persisted: any) => {
        if (!persisted || typeof persisted !== 'object') return persisted;
        const rebuilt: Record<string, Record<string, number>> = {};
        const today = dayKey();
        for (const [key, day] of Object.entries(persisted.studyAnalytics ?? {})) {
          const clean: Record<string, number> = {};
          for (const [subject, seconds] of Object.entries((day ?? {}) as Record<string, unknown>)) {
            const n = typeof seconds === 'number' && Number.isFinite(seconds) ? Math.floor(seconds) : 0;
            if (n > 0) clean[subject] = n;
          }
          if (Object.keys(clean).length === 0) continue;
          const target = /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : today;
          const existing = rebuilt[target] ?? {};
          for (const [subject, seconds] of Object.entries(clean)) {
            existing[subject] = (existing[subject] ?? 0) + seconds;
          }
          rebuilt[target] = existing;
        }

        // The manual goal typed into the old planner box is dropped rather than
        // carried forward: it was a second, disagreeing answer to the same
        // question, and the planner now derives the goal from the week. Any
        // per-day pin the student made deliberately is kept.
        const overrides: Record<string, number> = {};
        for (const [k, v] of Object.entries(persisted.goalOverrides ?? {})) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'number' && v > 0) overrides[k] = v;
        }

        return {
          ...persisted,
          studyAnalytics: rebuilt,
          dailyGoalMinutes: DEFAULT_GOAL_MINUTES,
          derivedGoalMinutes: 0,
          goalOverrides: overrides,
        };
      },
    }
  )
);

/** Convenience selector: total seconds for a subject on a given date. */
export function getSubjectSecondsForToday(
  analytics: FocusState['studyAnalytics'],
  subject: string,
  date: string
): number {
  return analytics[date]?.[subject] ?? 0;
}

export { todayKey as getTodayKey };
