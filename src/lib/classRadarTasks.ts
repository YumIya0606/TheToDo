import { useTaskStore } from '@/stores/taskStore';
import { usePlannerStore } from '@/stores/plannerStore';
import type { Commitment, Task } from '@/types';
import type { RadarEvent } from '@/lib/classRadar';
import { toPlannerSubject } from '@/lib/classRadar';

/**
 * Turning channel readings into things you actually do.
 *
 * A paper announced for Saturday is only useful if it is in the task list with the
 * date on it, so the existing due-soon logic, the dashboard counts and the
 * reminders all pick it up. Anything with a date and something to do becomes a
 * task; an announcement with neither stays in the schedule as a class.
 *
 * The rule this module exists to protect: **a class is not a task**. The recurring
 * class lives in the planner as a commitment. What arrives here is only the dated
 * work a class creates, carrying enough context to point back at it.
 */

export interface TaskDraft {
  title: string;
  description: string;
  dueDate: string | null;
  dueTime: string | null;
  subject: string;
  tags: string[];
  /** The class this work belongs to, as the channel named it. */
  relatedClass: string;
  /** The matching planner commitment, so the two halves of the app agree. */
  relatedClassId?: string;
  /** The date of the class itself, which is not always the same as the due date. */
  classDate?: string;
  /** Stable key, so a postponed paper moves instead of arriving twice. */
  autoSource: string;
}

const WORK_PATTERN =
  /\b(paper|test|attempt|submit|practise|practice|revise|watch|complete|solve|bring|finish|prepare)\b/i;

/** Does this reading actually ask something of the student? */
export function toTaskDraft(event: RadarEvent, commitments: Commitment[] = []): TaskDraft | null {
  if (!event.date) return null;
  if (event.status === 'cancelled' || event.status === 'completed') return null;

  const isWork =
    Boolean(event.action) ||
    event.isFullSyllabus ||
    WORK_PATTERN.test(`${event.title} ${event.action ?? ''}`);
  if (!isWork) return null;

  const subject = toPlannerSubject(event.subject);
  const title = event.action ? `${event.title} — ${event.action}` : event.title;

  return {
    title: title.slice(0, 120),
    description: [event.note, event.links.map((l) => l.url).join('\n')]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 1000),
    dueDate: event.date,
    dueTime: event.startTime ?? null,
    subject,
    relatedClass: event.title,
    relatedClassId: matchCommitment(event, commitments)?.id,
    classDate: event.date,
    autoSource: sourceKey(event),
    tags: ['class', event.classType, event.isFullSyllabus ? 'full-syllabus' : 'normal'].filter(
      Boolean
    ) as string[],
  };
}

/**
 * A key that survives a teacher changing the date.
 *
 * Keyed on the class, the subject and the kind of work — deliberately *not* the
 * date, because the date is exactly what a postponement changes. Keying on the
 * date is what produced a task and its own replacement sitting side by side.
 */
export function sourceKey(event: RadarEvent): string {
  const kind = event.isFullSyllabus ? 'full' : 'normal';
  return [event.subject, event.classType, event.title, kind]
    .map((p) => String(p ?? '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 48))
    .join('|');
}

/**
 * Find the timetable block this announcement belongs to.
 *
 * Matched on the class name and the subject, ignoring the time: a teacher who
 * moves a class from 15:00 to 17:00 is still running the same class, and the
 * student should see one commitment rather than a new one appearing.
 */
export function matchCommitment(
  event: RadarEvent,
  commitments: Commitment[]
): Commitment | undefined {
  const title = event.title.trim().toLowerCase();
  const subject = toPlannerSubject(event.subject).toLowerCase();
  return commitments.find((c) => {
    const label = c.label.trim().toLowerCase();
    const sameName = label === title || label.includes(title) || title.includes(label);
    const sameSubject = !c.subject || c.subject.toLowerCase() === subject;
    return sameName && sameSubject;
  });
}

export interface ImportResult {
  created: number;
  moved: number;
  drafts: TaskDraft[];
}

/** Drafts for everything not already in the list, under the latest reading. */
export function draftsFromEvents(
  events: RadarEvent[],
  tasks: Task[],
  commitments: Commitment[] = []
): TaskDraft[] {
  const seen = new Set(
    tasks.filter((t) => t.origin === 'class' && t.autoSource).map((t) => t.autoSource as string)
  );
  const out: TaskDraft[] = [];
  for (const e of events) {
    const draft = toTaskDraft(e, commitments);
    if (!draft) continue;
    if (seen.has(draft.autoSource)) continue;
    seen.add(draft.autoSource);
    out.push(draft);
  }
  return out;
}

/** Turn a draft into the shape the store's `addTask` accepts. */
export function draftToTask(d: TaskDraft) {
  return {
    title: d.title,
    description: d.description,
    dueDate: d.dueDate ?? undefined,
    dueTime: d.dueTime ?? undefined,
    isScheduled: Boolean(d.dueTime),
    status: 'todo' as const,
    category: d.subject,
    tags: d.tags,
    priority: 'high' as const,
    origin: 'class' as const,
    relatedClass: d.relatedClass,
    relatedClassId: d.relatedClassId,
    classDate: d.classDate,
    autoSource: d.autoSource,
  };
}

/**
 * Add the drafts, moving anything the channels have since re-dated.
 *
 * Returns what actually happened, so the screen can say "3 added, 1 moved to
 * Saturday" rather than a bare count that hides a change the student needed to
 * know about.
 */
export function commitDrafts(drafts: TaskDraft[]): ImportResult {
  if (drafts.length === 0) return { created: 0, moved: 0, drafts: [] };
  const { created, moved } = useTaskStore.getState().syncClassWork(drafts.map(draftToTask));
  return { created, moved, drafts };
}

/**
 * Bring the whole list back in line with the latest reading.
 *
 * The version to run when opening Classes: it corrects dates on existing tasks as
 * well as adding new ones, which is what stops the list drifting away from what
 * the teachers actually said.
 */
export function reconcileClassWork(events: RadarEvent[]): ImportResult {
  const { commitments } = usePlannerStore.getState();

  const incoming: TaskDraft[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    const d = toTaskDraft(e, commitments);
    if (!d || seen.has(d.autoSource)) continue;
    seen.add(d.autoSource);
    incoming.push(d);
  }
  if (incoming.length === 0) return { created: 0, moved: 0, drafts: [] };

  const { created, moved } = useTaskStore.getState().syncClassWork(incoming.map(draftToTask));
  return { created, moved, drafts: [] };
}

/** Whether this is work a class created, rather than something the student typed. */
export function isClassWork(t: Pick<Task, 'origin'>): boolean {
  return t.origin === 'class';
}
