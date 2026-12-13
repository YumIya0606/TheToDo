import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The planner store, driven directly.
 *
 * The merge rule was pinned before by *replicating* it in a test — and the copy in
 * the test was simpler than the real action, so the suite stayed green while the
 * real one replaced the student's hand-added classes. A test of a copy of the code
 * tests the copy. This drives the store itself.
 *
 * zustand's persist needs a localStorage, and the store reads the clock through
 * `appToday`, so both are stubbed before the module loads.
 */
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
});

const { usePlannerStore, isCommitmentActiveOn, weekKeyOf } = await import('./plannerStore');

const reset = () =>
  usePlannerStore.setState({
    commitments: [],
    onboarded: false,
    reminders: [],
  });

const handAdded = {
  id: 'hand-1',
  label: 'My own revision block',
  startTime: '21:00',
  endTime: '22:00',
  days: [1],
};

describe('loading the timetable never deletes what is already there', () => {
  beforeEach(reset);

  it('merges into a planner that has commitments but never finished onboarding', () => {
    // The setup guide can be dismissed; adding a block by hand does not mark the
    // student onboarded. Pressing the button then replaced everything.
    usePlannerStore.setState({ commitments: [handAdded], onboarded: false });
    usePlannerStore.getState().seedTimetable();

    const after = usePlannerStore.getState().commitments;
    expect(after.some((c) => c.id === 'hand-1')).toBe(true);
    expect(after.length).toBeGreaterThan(1);
  });

  it('still seeds a genuinely empty planner', () => {
    usePlannerStore.getState().seedTimetable();
    const after = usePlannerStore.getState().commitments;
    expect(after.length).toBeGreaterThan(1);
    expect(usePlannerStore.getState().onboarded).toBe(true);
  });

  it('adds nothing the second time', () => {
    usePlannerStore.getState().seedTimetable();
    const once = usePlannerStore.getState().commitments.length;
    usePlannerStore.getState().seedTimetable();
    expect(usePlannerStore.getState().commitments.length).toBe(once);
  });
});

describe('"not this week" lasts a week', () => {
  beforeEach(reset);

  const weekly = {
    id: 'w1',
    label: 'Physics Theory Class',
    startTime: '15:00',
    endTime: '19:00',
    days: [3],
  };

  /** Dates relative to today, so this does not rot when the week rolls over. */
  const monday = (offsetWeeks = 0) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offsetWeeks * 7);
    return d;
  };
  const dayOfWeek = (offsetWeeks: number, day: number) => {
    const d = monday(offsetWeeks);
    d.setDate(d.getDate() + day);
    return d;
  };

  it('hides the class on every day of the week it was marked in', () => {
    usePlannerStore.setState({ commitments: [{ ...weekly }], onboarded: true });
    usePlannerStore.getState().toggleOffThisWeek('w1');

    const marked = usePlannerStore.getState().commitments[0];
    expect(marked.offWeekKey).toBe(weekKeyOf(new Date()));

    // Every day of this week is off, not just today.
    for (let d = 0; d < 7; d++) {
      expect(isCommitmentActiveOn(marked, dayOfWeek(0, d))).toBe(false);
    }
  });

  it('comes back the following week', () => {
    usePlannerStore.setState({ commitments: [{ ...weekly }], onboarded: true });
    usePlannerStore.getState().toggleOffThisWeek('w1');
    const marked = usePlannerStore.getState().commitments[0];

    expect(isCommitmentActiveOn(marked, dayOfWeek(1, 3))).toBe(true);
    expect(isCommitmentActiveOn(marked, dayOfWeek(2, 3))).toBe(true);
  });

  it('clears the week when the skip is turned off again', () => {
    usePlannerStore.setState({ commitments: [{ ...weekly }], onboarded: true });
    usePlannerStore.getState().toggleOffThisWeek('w1');
    usePlannerStore.getState().toggleOffThisWeek('w1');
    const row = usePlannerStore.getState().commitments[0];
    expect(row.offThisWeek).toBe(false);
    expect(row.offWeekKey).toBeUndefined();
  });
});
