import { describe, expect, it, beforeEach } from 'vitest';
import { applyBoosterChangeWithStudy } from '@/lib/boosterStudy';
import { useBoosterStore, reduceBoosterAction, type BoosterSeries } from '@/stores/boosterStore';
import { useFocusStore, getTodayKey } from '@/stores/focusStore';

/**
 * Booster watch time and Focus Mode time share one physics total, so every
 * booster action has to move that total by exactly the right amount — once.
 *
 * The reconciliation used to diff the series' total watched minutes and apply the
 * difference to today, which meant an unwatch on a later day did nothing (the
 * clamp at zero swallowed it) and two toggles of one 60-minute video left 120
 * minutes on the clock. These tests are that bug, pinned.
 */

const PHYS = 'AL Physics';

const series = (episodes: Array<{ num: number; minutes: number; watched: boolean }>): BoosterSeries[] => [
  { id: 'speed', name: 'Speed', episodes },
];

const seed = (episodes: Array<{ num: number; minutes: number; watched: boolean }>) => {
  useBoosterStore.setState({ series: series(episodes) });
  useFocusStore.setState({ studyAnalytics: {} });
};

const physicsToday = () =>
  useFocusStore.getState().studyAnalytics[getTodayKey()]?.[PHYS] ?? 0;

describe('booster watch time and the study record', () => {
  beforeEach(() => {
    useTaskStoreReset();
  });

  it('adds an episode length once when it is marked watched', () => {
    seed([{ num: 1, minutes: 60, watched: false }]);

    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });

    expect(physicsToday()).toBe(60 * 60);
  });

  it('takes it back out when the episode is unmarked', () => {
    seed([{ num: 1, minutes: 60, watched: false }]);

    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });

    expect(physicsToday()).toBe(0);
  });

  it('does not double count across tick, untick, tick', () => {
    seed([{ num: 1, minutes: 60, watched: false }]);

    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });

    // One episode of an hour is one hour, however many times it was tapped.
    expect(physicsToday()).toBe(60 * 60);
  });

  it('corrects the total when the length of a watched episode changes', () => {
    seed([{ num: 1, minutes: 60, watched: false }]);
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    expect(physicsToday()).toBe(60 * 60);

    applyBoosterChangeWithStudy({ type: 'setMinutes', series: 'speed', num: 1, minutes: 30 });

    expect(physicsToday()).toBe(30 * 60);
  });

  it('takes the minutes back when a series is reset', () => {
    seed([
      { num: 1, minutes: 45, watched: false },
      { num: 2, minutes: 45, watched: false },
    ]);
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 2 });
    expect(physicsToday()).toBe(90 * 60);

    applyBoosterChangeWithStudy({ type: 'reset', series: 'speed' });

    expect(physicsToday()).toBe(0);
  });

  it('takes the minutes back when the series is shortened past watched episodes', () => {
    seed([
      { num: 1, minutes: 30, watched: false },
      { num: 2, minutes: 30, watched: false },
      { num: 3, minutes: 30, watched: false },
    ]);
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 3 });
    expect(physicsToday()).toBe(30 * 60);

    applyBoosterChangeWithStudy({ type: 'setCount', series: 'speed', count: 2 });

    expect(physicsToday()).toBe(0);
    expect(useBoosterStore.getState().series[0].episodes).toHaveLength(2);
  });

  it('leaves Focus Mode minutes alone when an episode is unwatched', () => {
    // 20 minutes of timer study plus a 60-minute video that is then unwatched.
    seed([{ num: 1, minutes: 60, watched: false }]);
    useFocusStore.getState().addManualTime(PHYS, 20 * 60, getTodayKey());
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    // Now 20 minutes of timer study + a 60-minute video that is then unwatched.
    applyBoosterChangeWithStudy({ type: 'toggle', series: 'speed', num: 1 });
    // The tick credited the video, the untick removed only the video.
    expect(physicsToday()).toBe(20 * 60);
  });

  it('keeps a watched episode\'s own length when a range is marked', () => {
    seed([
      { num: 1, minutes: 60, watched: true },
      { num: 2, minutes: 30, watched: false },
    ]);

    const after = reduceBoosterAction(
      useBoosterStore.getState().series,
      { type: 'markRange', series: 'speed', from: 1, to: 2, minutes: 30 }
    );

    // Episode 1 keeps the 60 minutes it was watched at; only the newly marked
    // episode takes the chosen length.
    expect(after[0].episodes[0].minutes).toBe(60);
    expect(after[0].episodes[1].minutes).toBe(30);
  });

  it('refuses to set a series to zero episodes', () => {
    const before = series([{ num: 1, minutes: 30, watched: true }]);
    const after = reduceBoosterAction(before, { type: 'setCount', series: 'speed', count: 0 });

    expect(after[0].episodes).toHaveLength(1);
  });
});

/** The booster store is persisted; start each test from a clean one. */
function useTaskStoreReset() {
  useBoosterStore.setState({ series: [] });
  useFocusStore.setState({ studyAnalytics: {} });
}
