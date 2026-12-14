import { describe, expect, it } from 'vitest';
import { matrixQuadrant, isUrgent } from './matrix';

const TODAY = '2026-12-14'; // a Monday
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('the Eisenhower matrix', () => {
  it('puts every task in exactly one quadrant', () => {
    const tasks = [
      { priority: 'urgent' as const, dueDate: day(30) },
      { priority: 'high' as const, dueDate: day(-3) },
      { priority: 'medium' as const },
      { priority: 'low' as const, dueDate: day(1) },
    ];
    const placed = tasks.map((t) => matrixQuadrant(t, TODAY));
    expect(new Set(placed).size).toBeGreaterThan(1);
    // The bug this replaces: two quadrants shared a priority list, so a high task
    // appeared under both "Do First" and "Delegate".
    expect(placed[1]).toBe('urgent-important');
    expect(placed[3]).toBe('urgent-not-important');
  });

  it('reads importance from the priority a student actually picks', () => {
    // Medium is work they mean to do, so it is not "Eliminate".
    expect(matrixQuadrant({ priority: 'medium' }, TODAY)).toBe('not-urgent-important');
    expect(matrixQuadrant({ priority: 'low' }, TODAY)).toBe('not-urgent-not-important');
  });

  it('calls something due tomorrow urgent, and next month not', () => {
    expect(isUrgent({ priority: 'low', dueDate: day(1) }, TODAY)).toBe(true);
    expect(isUrgent({ priority: 'low', dueDate: day(9) }, TODAY)).toBe(false);
    expect(isUrgent({ priority: 'low' }, TODAY)).toBe(false);
  });

  it('treats an overdue date as urgent whatever the horizon says', () => {
    expect(isUrgent({ priority: 'medium', dueDate: day(-20) }, TODAY)).toBe(true);
  });

  it('never counts a task in two quadrants', () => {
    const priorities = ['low', 'medium', 'high', 'urgent'] as const;
    const dates = [undefined, day(-1), day(1), day(3), day(40)];
    for (const priority of priorities) {
      for (const dueDate of dates) {
        const q = matrixQuadrant({ priority, dueDate }, TODAY);
        expect(['urgent-important', 'not-urgent-important', 'urgent-not-important', 'not-urgent-not-important'])
          .toContain(q);
      }
    }
  });
});
