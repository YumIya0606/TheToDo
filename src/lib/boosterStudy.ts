import {
  reduceBoosterAction,
  selectSeries,
  useBoosterStore,
  type BoosterAction,
  type BoosterEpisode,
  type BoosterKind,
  type BoosterSeries,
} from '@/stores/boosterStore';
import { getTodayKey, useFocusStore } from '@/stores/focusStore';

/** Boosters are physics-tuition videos — their watch time counts here. */
export const PHYSICS_SUBJECT = 'AL Physics';

function watchedMinutes(series: BoosterSeries | undefined): number {
  if (!series) return 0;
  let sum = 0;
  for (const e of series.episodes) if (e.watched) sum += e.minutes;
  return sum;
}

/** Kept for the screens that show a total. */
export { watchedMinutes };

/**
 * Apply a booster change. Safe to run in any window — touches only the booster
 * store's in-memory state. The overlay uses this on a local view copy.
 */
export function applyBoosterChange(a: BoosterAction) {
  useBoosterStore.setState((st) => ({ series: reduceBoosterAction(st.series, a) }));
}

/** What an episode should have put into the study record, given its state now. */
function owed(e: BoosterEpisode): number {
  return e.watched ? e.minutes : 0;
}

/**
 * Bring the study record back in line with the episode list, episode by episode.
 *
 * This replaces the old approach of diffing the series' total watched minutes and
 * applying the difference to today. That had three holes:
 *
 * - the credit went to whichever day the episode was ticked, but the correction
 *   came out of *today*, so unwatching on a later day silently failed;
 * - `addManualTime` clamps at zero, so a negative delta was a no-op — tick, untick,
 *   tick on one 60-minute episode left 120 phantom minutes;
 * - resetting a series, shrinking its count, or shortening an episode all removed
 *   watch history from the panel without taking the minutes back out.
 *
 * Working per episode means each correction is a known number against a known day,
 * and an episode that disappears from the list still has its credit removed because
 * the ledger is read before the change and reconciled after it.
 */
function reconcileStudyTime(before: BoosterSeries | undefined, kind: BoosterKind) {
  const after = selectSeries(useBoosterStore.getState(), kind);
  const focus = useFocusStore.getState();
  const today = getTodayKey();

  /** Episode number → what it owed before this change, and on which day. */
  const prior = new Map<number, { owed: number; day: string }>();
  for (const e of before?.episodes ?? []) {
    // An episode from before this ledger existed was, at best, credited today.
    const owedBefore = e.creditedMinutes ?? owed(e);
    if (owedBefore > 0) prior.set(e.num, { owed: owedBefore, day: e.creditedDay ?? today });
  }

  const settled = new Map<number, { creditedMinutes: number; creditedDay: string }>();

  // `delta` is in minutes, because that is the unit an episode is measured in.
  // `studyAnalytics` is in seconds. Getting this wrong once already cost an hour
  // of study time a factor of sixty.
  const adjust = (day: string, deltaMinutes: number) => {
    const seconds = Math.round(deltaMinutes * 60);
    if (seconds > 0) focus.addManualTime(PHYSICS_SUBJECT, seconds, day);
    else if (seconds < 0) focus.subtractTime(PHYSICS_SUBJECT, -seconds, day);
  };

  for (const e of after?.episodes ?? []) {
    const was = prior.get(e.num);
    const now = owed(e);

    if (was) {
      // The credit already exists on `was.day`; correct it there, not here.
      if (was.owed !== now) adjust(was.day, now - was.owed);
      if (now > 0) settled.set(e.num, { creditedMinutes: now, creditedDay: was.day });
      prior.delete(e.num);
    } else if (now > 0) {
      adjust(today, now);
      settled.set(e.num, { creditedMinutes: now, creditedDay: today });
    }
  }

  // Whatever is left in `prior` is an episode that no longer exists (or is no
  // longer watched): take its minutes back off the day that received them.
  for (const { owed: owedBefore, day } of prior.values()) {
    adjust(day, -owedBefore);
  }

  // Write the ledger back, so the next change has an exact number to correct.
  useBoosterStore.setState((st) => ({
    series: st.series.map((s) =>
      s.id !== kind
        ? s
        : {
            ...s,
            episodes: s.episodes.map((e) => {
              const c = settled.get(e.num);
              return c ? { ...e, ...c } : { ...e, creditedMinutes: undefined, creditedDay: undefined };
            }),
          }
    ),
  }));
}

/**
 * Apply a booster change and keep physics study time in step with it.
 *
 * Main window only: the analytics store is owned by the main window, so running
 * this from the overlay would clobber it with a partial copy. The overlay emits
 * `booster-action` instead and the main window calls this.
 */
export function applyBoosterChangeWithStudy(a: BoosterAction) {
  const before = selectSeries(useBoosterStore.getState(), a.series);
  applyBoosterChange(a);
  reconcileStudyTime(before, a.series);
}
