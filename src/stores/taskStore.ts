import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Task } from '@/types';

export type TaskScope = 'all' | 'class' | 'mine';

interface TaskState {
  tasks: Task[];
  /** Which lane the list is showing. Kept here so the choice survives a reload. */
  scope: TaskScope;
  /** Whether to group the list by when things are due, rather than flat. */
  groupByDue: boolean;

  addTask: (task: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'completedSubtasks' | 'totalSubtasks'>) => void;
  updateTask: (id: string, task: Partial<Task>) => void;
  deleteTask: (id: string) => void;
  getTaskById: (id: string) => Task | undefined;
  toggleSubtask: (taskId: string, subtaskId: string) => void;
  markTaskNotified: (taskId: string) => void;
  clearCompleted: () => void;
  setScope: (scope: TaskScope) => void;
  setGroupByDue: (on: boolean) => void;

  /**
   * Bring imported class work in line with the latest reading.
   *
   * This is the difference between a task list that stays readable and one that
   * does not. Teachers move and re-announce things constantly, so the same paper
   * comes back with a new date. Matched on `autoSource`, the existing task's date
   * and time are corrected in place rather than a second copy being added — the
   * student attempts it once, on the day it is actually due.
   *
   * Returns how many were created, moved and left alone.
   */
  syncClassWork: (
    incoming: Array<Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'completedSubtasks' | 'totalSubtasks'>>
  ) => { created: number; moved: number; unchanged: number };

  /**
   * Housekeeping for imported work.
   *
   * Class work is a record of a specific day, so once that day is past it stops
   * being a to-do. Without this the list fills with papers from three weeks ago
   * that nobody is ever going to tick off, which is the mess the origin flag was
   * added to prevent. The student's own tasks are never touched.
   */
  clearStaleClassWork: (beforeDate: string) => number;
}

let counter = 0;
/** Monotonic within a session, so two tasks added in the same millisecond differ. */
const nextId = () => `${Date.now()}-${counter++}`;

const sameInstant = (a?: string, b?: string) => (a ?? null) === (b ?? null);

export const useTaskStore = create<TaskState>()(
  persist(
    (set, get) => ({
      tasks: [],
      scope: 'all',
      groupByDue: true,

      addTask: (task) =>
        set((state) => {
          const totalSubtasks = task.subtasks?.length || 0;
          const completedSubtasks = task.subtasks?.filter((s) => s.isCompleted).length || 0;
          return {
            tasks: [
              {
                ...task,
                id: nextId(),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                totalSubtasks,
                completedSubtasks,
              },
              ...state.tasks,
            ],
          };
        }),

      updateTask: (id, updated) =>
        set((state) => ({
          tasks: state.tasks.map((t) => {
            if (t.id !== id) return t;
            let newTotal = t.totalSubtasks;
            let newCompleted = t.completedSubtasks;
            if (updated.subtasks) {
              newTotal = updated.subtasks.length;
              newCompleted = updated.subtasks.filter((s) => s.isCompleted).length;
            }
            return {
              ...t,
              ...updated,
              totalSubtasks: newTotal,
              completedSubtasks: newCompleted,
              updatedAt: new Date().toISOString(),
            };
          }),
        })),

      deleteTask: (id) => set((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) })),
      getTaskById: (id) => get().tasks.find((t) => t.id === id),

      toggleSubtask: (taskId, subtaskId) =>
        set((state) => ({
          tasks: state.tasks.map((t) => {
            if (t.id !== taskId || !t.subtasks) return t;
            const newSubtasks = t.subtasks.map((s) =>
              s.id === subtaskId ? { ...s, isCompleted: !s.isCompleted } : s
            );
            return {
              ...t,
              subtasks: newSubtasks,
              completedSubtasks: newSubtasks.filter((s) => s.isCompleted).length,
              totalSubtasks: newSubtasks.length,
              updatedAt: new Date().toISOString(),
            };
          }),
        })),

      markTaskNotified: (taskId) =>
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === taskId ? { ...t, notified: true, updatedAt: new Date().toISOString() } : t
          ),
        })),

      clearCompleted: () =>
        set((state) => ({ tasks: state.tasks.filter((t) => t.status !== 'completed') })),

      setScope: (scope) => set({ scope }),
      setGroupByDue: (on) => set({ groupByDue: on }),

      syncClassWork: (incoming) => {
        let created = 0;
        let moved = 0;
        let unchanged = 0;

        set((state) => {
          // Index the existing imported work by its source key. A task with no key
          // is one the student typed or an older import, and is never rewritten.
          const bySource = new Map<string, Task>();
          for (const t of state.tasks) {
            if (t.origin === 'class' && t.autoSource) bySource.set(t.autoSource, t);
          }

          const next = [...state.tasks];
          for (const draft of incoming) {
            const key = draft.autoSource;
            const existing = key ? bySource.get(key) : undefined;

            if (!existing) {
              const task: Task = {
                ...draft,
                origin: 'class',
                id: nextId(),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                totalSubtasks: draft.subtasks?.length || 0,
                completedSubtasks: draft.subtasks?.filter((s) => s.isCompleted).length || 0,
              };
              next.unshift(task);
              if (key) bySource.set(key, task);
              created += 1;
              continue;
            }

            const dateChanged = !sameInstant(existing.dueDate, draft.dueDate);
            const timeChanged = !sameInstant(existing.dueTime, draft.dueTime);
            if (!dateChanged && !timeChanged) {
              unchanged += 1;
              continue;
            }

            // Move it, and say so in the description so the history is visible
            // rather than the date silently changing under the student.
            const at = next.findIndex((t) => t.id === existing.id);
            if (at < 0) continue;
            const note = dateChanged
              ? `${draft.dueDate ?? ''} (moved from ${existing.dueDate ?? 'no date'})`
              : `${existing.dueDate ?? ''} (time moved from ${existing.dueTime ?? '—'})`;
            next[at] = {
              ...existing,
              dueDate: draft.dueDate,
              dueTime: draft.dueTime,
              isScheduled: draft.isScheduled,
              classDate: draft.classDate ?? existing.classDate,
              relatedClass: draft.relatedClass ?? existing.relatedClass,
              relatedClassId: draft.relatedClassId ?? existing.relatedClassId,
              description: `${draft.description ?? existing.description ?? ''}\nMoved: ${note}`.slice(0, 1200),
              updatedAt: new Date().toISOString(),
            };
            moved += 1;
          }

          return { tasks: next };
        });

        return { created, moved, unchanged };
      },

      clearStaleClassWork: (beforeDate) => {
        let removed = 0;
        set((state) => {
          const keep = state.tasks.filter((t) => {
            if (t.origin !== 'class') return true;
            // Undated class work stays: "watch this recording" has no deadline to
            // pass, so it can never be stale.
            if (!t.dueDate) return true;
            if (t.dueDate >= beforeDate) return true;
            // Everything else from before the cut-off goes, ticked or not. This
            // used to drop *completed* class work from any date — including today —
            // while the button that calls it said "Clear N past" and counted only
            // the unticked ones, so a housekeeping click quietly deleted work the
            // student had finished this morning.
            removed += 1;
            return false;
          });
          if (removed === 0) return state;
          return { tasks: keep };
        });
        return removed;
      },
    }),
    {
      name: 'thetodo-task-storage',
    }
  )
);

/** Everything due in the past, newest first — what a "what did I miss" view needs. */
export function overdueTasks(tasks: Task[], today: string): Task[] {
  return tasks.filter((t) => t.status !== 'completed' && t.dueDate && t.dueDate < today);
}
