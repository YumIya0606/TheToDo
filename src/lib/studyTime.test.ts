import { describe, expect, it, beforeEach } from 'vitest';
import { useFocusStore, dayKey } from '@/stores/focusStore';
import {
  commitmentDuration,
  freeMinutesForDay,
  studyBudget,
} from '@/stores/plannerStore';
import type { Commitment } from '@/types';

/**
 * The study clock is the one thing in this app that must never be wrong.
 *
 * A session that is not saved, or is saved twice, or lands on the wrong day, is
 * not a cosmetic bug — it is the record of what a student did with their evening,
 * and the stars, the streak and the planner all read from it.
 */

const reset = () =>
  useFocusStore.setState({
    studyAnalytics: {},
    selectedSubject: null,
    currentSessionSeconds: 0,
    accumulatedSeconds: 0,
    sessionStartedAt: null,
    sessionDayKey: null,
    isRunning: false,
  });

describe('the session clock', () => {
  beforeEach(reset);

  it('saves what was studied when the session is ended', () => {
    useFocusStore.setState({
      selectedSubject: 'AL Physics',
      currentSessionSeconds: 1500,
      sessionDayKey: dayKey(),
    });

    const saved = useFocusStore.getState().commitSession();

    expect(saved).toBe(1500);
    expect(useFocusStore.getState().studyAnalytics[dayKey()]['AL Physics']).toBe(1500);
    // And the stopwatch is cleared, so the same seconds cannot be saved twice.
    expect(useFocusStore.getState().currentSessionSeconds).toBe(0);
  });

  it('adds to a total that is already there rather than replacing it', () => {
    useFocusStore.setState({
      selectedSubject: 'AL Physics',
      studyAnalytics: { [dayKey()]: { 'AL Physics': 600 } },
      currentSessionSeconds: 300,
      sessionDayKey: dayKey(),
    });

    useFocusStore.getState().commitSession();

    expect(useFocusStore.getState().studyAnalytics[dayKey()]['AL Physics']).toBe(900);
  });

  it('saves nothing when no subject was chosen, so time cannot be assigned by guess', () => {
    useFocusStore.setState({ selectedSubject: null, currentSessionSeconds: 900 });

    expect(useFocusStore.getState().commitSession()).toBe(0);
    expect(useFocusStore.getState().studyAnalytics).toEqual({});
  });

  it('credits the part of a session that happened before midnight to that day', () => {
    // A session that started yesterday is credited there, not wholly to today.
    const yesterday = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${d.getFullYear()}-${mm}-${dd}`;
    })();

    useFocusStore.setState({
      selectedSubject: 'Combined Maths',
      currentSessionSeconds: 600,
      sessionDayKey: yesterday,
    });

    useFocusStore.getState().commitSession();

    const { studyAnalytics } = useFocusStore.getState();
    const onYesterday = studyAnalytics[yesterday]?.['Combined Maths'] ?? 0;
    const onToday = studyAnalytics[dayKey()]?.['Combined Maths'] ?? 0;
    // The split depends on the wall clock, but no second may be lost or invented.
    expect(onYesterday + onToday).toBe(600);
  });

  it('takes time back out when a watched episode is unwatched', () => {
    useFocusStore.setState({
      studyAnalytics: { [dayKey()]: { 'AL Physics': 3600 } },
    });

    useFocusStore.getState().subtractTime('AL Physics', 3600, dayKey());

    // Zero means zero, and the empty day is dropped rather than kept as a zero row.
    expect(useFocusStore.getState().studyAnalytics[dayKey()]).toBeUndefined();
  });

  it('never goes below zero when subtracting more than is recorded', () => {
    useFocusStore.setState({
      studyAnalytics: { [dayKey()]: { 'AL Physics': 600 } },
    });

    useFocusStore.getState().subtractTime('AL Physics', 7200, dayKey());

    expect(useFocusStore.getState().studyAnalytics[dayKey()]).toBeUndefined();
  });

  it('advances from the clock, so a missed tick does not lose time', () => {
    useFocusStore.setState({
      isRunning: true,
      sessionStartedAt: Date.now() - 5000,
      accumulatedSeconds: 0,
      currentSessionSeconds: 0,
    });

    useFocusStore.getState().tick();

    // Five seconds of wall clock, not one callback's worth.
    expect(useFocusStore.getState().currentSessionSeconds).toBeGreaterThanOrEqual(5);
  });

  it('does not advance while paused', () => {
    useFocusStore.setState({
      isRunning: false,
      sessionStartedAt: null,
      accumulatedSeconds: 120,
      currentSessionSeconds: 120,
    });

    useFocusStore.getState().tick();

    expect(useFocusStore.getState().currentSessionSeconds).toBe(120);
  });
});

describe('the planner arithmetic the budget is built on', () => {
  const block = (over: Partial<Commitment>): Commitment =>
    ({
      id: 'c',
      label: 'Block',
      startTime: '09:00',
      endTime: '10:00',
      days: [0, 1, 2, 3, 4, 5, 6],
      ...over,
    }) as Commitment;

  it('reads a zero-length block as zero, not as a whole day', () => {
    expect(commitmentDuration({ startTime: '08:00', endTime: '08:00' })).toBe(0);
  });

  it('reads a block that ends before it starts as overnight only when it looks it', () => {
    // 22:00 → 02:00 is four hours.
    expect(commitmentDuration({ startTime: '22:00', endTime: '02:00' })).toBe(240);
    // 10:00 → 09:00 is a typo, not twenty-three hours.
    expect(commitmentDuration({ startTime: '10:00', endTime: '09:00' })).toBe(60);
  });

  it('counts an overlap once, not twice', () => {
    const commitments = [
      block({ id: 'school', startTime: '07:30', endTime: '13:30' }),
      block({ id: 'tuition', startTime: '12:00', endTime: '14:00' }),
    ];
    // Union is 07:30–14:00 = 390 minutes, so 1440 − 390 = 1050 free.
    expect(freeMinutesForDay(commitments, 1)).toBe(1050);
  });

  it('caps the study budget at something a person can keep', () => {
    // An empty timetable is 1,440 free minutes; 80% of that was a 19-hour goal.
    expect(studyBudget(1440, 0.8)).toBe(720);
    expect(studyBudget(300, 0.5)).toBe(150);
  });
});

describe('a session restored from a previous day', () => {
  /**
   * Closing the app mid-session and reopening it the next day must not move the
   * work: the stopwatch comes back without a live start time on purpose (so the
   * hours the machine was off are not counted), and the midnight split used to read
   * that as "all of it happened after midnight" — an evening's study credited to the
   * morning after.
   */
  it('credits the day it was recorded on, not today', async () => {
    const { useFocusStore } = await import('@/stores/focusStore');
    const { appToday } = await import('@/lib/today');
    const yesterday = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();

    useFocusStore.setState({
      studyAnalytics: {},
      selectedSubject: 'AL Physics',
      currentSessionSeconds: 3600,
      sessionDayKey: yesterday,
      sessionStartedAt: null,
      isRunning: false,
    });

    useFocusStore.getState().commitSession();
    const after = useFocusStore.getState().studyAnalytics;

    expect(after[yesterday]?.['AL Physics']).toBe(3600);
    expect(after[appToday()]?.['AL Physics'] ?? 0).toBe(0);
  });
});
