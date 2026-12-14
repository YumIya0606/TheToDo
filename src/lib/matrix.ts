import type { Priority } from '@/types';

/**
 * Eisenhower placement, as one function.
 *
 * The matrix has two axes, so it needs two questions. Both "Do First" and "Delegate"
 * used to filter on the same priority list, which put the same task in two quadrants
 * at once — five tasks filled six slots. Keeping the rule here (and returning one
 * answer per task) makes double-counting impossible by construction.
 *
 * Important is the flag the student set. Medium counts, because it is the priority
 * chosen for work they mean to do; low is the one that means "if there is time".
 * Urgent is "due now" or the urgent flag itself.
 */
export const IMPORTANT: Priority[] = ['urgent', 'high', 'medium'];

/** Due within two days is urgent — the horizon a week-ahead plan can still act on. */
export const URGENT_HORIZON_DAYS = 2;

export type QuadrantId =
  | 'urgent-important'
  | 'not-urgent-important'
  | 'urgent-not-important'
  | 'not-urgent-not-important';

export function isUrgent(task: { priority: Priority; dueDate?: string }, today: string): boolean {
  if (task.priority === 'urgent') return true;
  if (!task.dueDate) return false;
  const horizon = new Date(`${today}T00:00:00`);
  horizon.setDate(horizon.getDate() + URGENT_HORIZON_DAYS);
  return task.dueDate <= horizon.toISOString().slice(0, 10);
}

export function matrixQuadrant(
  task: { priority: Priority; dueDate?: string },
  today: string
): QuadrantId {
  const important = IMPORTANT.includes(task.priority);
  const urgent = isUrgent(task, today);
  if (important) return urgent ? 'urgent-important' : 'not-urgent-important';
  return urgent ? 'urgent-not-important' : 'not-urgent-not-important';
}
