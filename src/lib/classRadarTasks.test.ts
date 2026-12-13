import { describe, expect, it } from 'vitest';
import {
  draftsFromEvents,
  toTaskDraft,
  sourceKey,
  matchCommitment,
} from '@/lib/classRadarTasks';
import { useTaskStore } from '@/stores/taskStore';
import type { RadarEvent } from '@/lib/classRadar';
import type { Commitment, Task } from '@/types';

const ev = (over: Partial<RadarEvent> = {}): RadarEvent => ({
  id: 1,
  subject: 'physics',
  classType: 'paper',
  title: '2027 Physics Paper 02',
  date: '2026-10-02',
  startTime: '07:00',
  endTime: '12:00',
  status: 'scheduled',
  isFullSyllabus: true,
  note: '',
  action: null,
  urgency: 'normal',
  confidence: 0.8,
  links: [],
  sources: [],
  ...over,
});

const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 't1',
    title: '2027 Physics Paper 02',
    status: 'todo',
    priority: 'medium',
    category: 'AL Physics',
    tags: ['class'],
    origin: 'class',
    completedSubtasks: 0,
    totalSubtasks: 0,
    createdAt: '',
    updatedAt: '',
    dueDate: '2026-10-02',
    ...over,
  }) as Task;

const commitment = (over: Partial<Commitment> = {}): Commitment =>
  ({
    id: 'c1',
    label: '2027 Physics Paper 02',
    startTime: '07:00',
    endTime: '12:00',
    days: [3],
    subject: 'AL Physics',
    ...over,
  }) as Commitment;

describe('turning a reading into a task', () => {
  it('makes a task from a paper, dated and tagged', () => {
    const d = toTaskDraft(ev());
    expect(d).not.toBeNull();
    expect(d!.dueDate).toBe('2026-10-02');
    expect(d!.subject).toBe('AL Physics');
    expect(d!.tags).toContain('class');
    expect(d!.tags).toContain('full-syllabus');
  });

  it('includes the action in the title when there is one', () => {
    const d = toTaskDraft(ev({ action: 'Submit answers by 12:30 PM' }));
    expect(d!.title).toContain('Submit answers by 12:30 PM');
  });

  it('skips an announcement with nothing to do', () => {
    expect(toTaskDraft(ev({ title: 'Class today at 7:00', isFullSyllabus: false, action: null }))).toBeNull();
  });

  it('skips a cancelled class and one with no date', () => {
    expect(toTaskDraft(ev({ status: 'cancelled' }))).toBeNull();
    expect(toTaskDraft(ev({ date: null }))).toBeNull();
  });

  it('picks up a recording to watch', () => {
    const d = toTaskDraft(
      ev({ title: 'YouTube premiere', classType: 'theory', isFullSyllabus: false, action: 'Watch the recording' })
    );
    expect(d).not.toBeNull();
  });
});

describe('linking work back to the timetable', () => {
  it('finds the recurring class this work belongs to', () => {
    const d = toTaskDraft(ev(), [commitment()]);
    expect(d!.relatedClassId).toBe('c1');
  });

  it('leaves it unset when nothing in the timetable matches', () => {
    const d = toTaskDraft(ev(), [commitment({ label: 'Applied Paper Class' })]);
    expect(d!.relatedClassId).toBeUndefined();
  });

  it('still matches when the teacher moves the time, because the class is the same class', () => {
    const d = toTaskDraft(ev({ startTime: '17:00' }), [commitment({ startTime: '07:00' })]);
    expect(d!.relatedClassId).toBe('c1');
  });
});

describe('the source key', () => {
  /**
   * The guarantee this exists for: a postponed paper must not turn into two tasks.
   * If the key included the date, every postponement would create a second copy of
   * the same paper sitting next to the first.
   */
  it('is the same when only the date changes', () => {
    expect(sourceKey(ev({ date: '2026-10-02' }))).toBe(sourceKey(ev({ date: '2026-10-09' })));
  });

  it('is the same when only the time changes', () => {
    expect(sourceKey(ev({ startTime: '07:00' }))).toBe(sourceKey(ev({ startTime: '17:00' })));
  });

  it('differs for a different class', () => {
    expect(sourceKey(ev())).not.toBe(sourceKey(ev({ title: 'Paper 03' })));
  });

  it('differs for a different subject', () => {
    expect(sourceKey(ev())).not.toBe(sourceKey(ev({ subject: 'combined_maths' })));
  });
});

describe('no duplicates', () => {
  it('does not offer the same reading twice', () => {
    const events = [ev({ id: 1 }), ev({ id: 1 }), ev({ id: 2, title: 'Something else' })];
    const drafts = draftsFromEvents(events, []);
    expect(drafts).toHaveLength(2);
  });

  it('skips a reading already imported as a task', () => {
    const existing = [task({ autoSource: sourceKey(ev()) })];
    expect(draftsFromEvents([ev()], existing)).toHaveLength(0);
  });

  it('ignores the student\'s own tasks, so a same-named one is unaffected', () => {
    const plain = [task({ origin: 'manual', tags: ['home'], autoSource: undefined })];
    expect(draftsFromEvents([ev()], plain)).toHaveLength(1);
  });
});

describe('bringing the list back in line with the channels', () => {
  const reset = () => {
    useTaskStore.setState({ tasks: [] });
  };

  it('adds a new reading once', () => {
    reset();
    const drafts = draftsFromEvents([ev()], []);
    expect(commitResult(drafts)).toMatchObject({ created: 1, moved: 0 });
    expect(useTaskStore.getState().tasks).toHaveLength(1);
  });

  it('leaves an unchanged reading alone', () => {
    reset();
    commitResult(draftsFromEvents([ev()], []));
    const second = draftsFromEvents([ev()], useTaskStore.getState().tasks);
    expect(second).toHaveLength(0);
  });

  /**
   * The reason the whole source-key design exists. A paper announced for Friday
   * and then re-announced for Saturday is one piece of work that moved, and the
   * student must attempt it once.
   */
  it('moves a task when the teacher postpones the paper, rather than adding a second', () => {
    reset();
    const first = draftsFromEvents([ev({ date: '2026-10-02' })], []);
    expect(commitResult(first).created).toBe(1);

    const moved = draftsFromEvents([ev({ date: '2026-10-09' })], []);
    const result = commitResult(moved);

    expect(result.created).toBe(0);
    expect(result.moved).toBe(1);
    expect(useTaskStore.getState().tasks).toHaveLength(1);
    expect(useTaskStore.getState().tasks[0].dueDate).toBe('2026-10-09');
  });

  it('records the move in the description, so the change is visible', () => {
    reset();
    commitResult(draftsFromEvents([ev({ date: '2026-10-02' })], []));
    commitResult(draftsFromEvents([ev({ date: '2026-10-09' })], []));
    expect(useTaskStore.getState().tasks[0].description).toContain('2026-10-02');
  });

  it('never rewrites a task the student typed themselves', () => {
    reset();
    useTaskStore.setState({
      tasks: [task({ id: 'mine', origin: 'manual', autoSource: undefined, dueDate: '2026-10-02' })],
    });
    const result = commitResult(draftsFromEvents([ev({ date: '2026-10-09' })], []));
    expect(result.created).toBe(1);
    // The original is untouched, and the new one is alongside it.
    const dates = useTaskStore.getState().tasks.map((t) => t.dueDate);
    expect(dates).toContain('2026-10-02');
    expect(dates).toContain('2026-10-09');
  });
});

describe('clearing past class work', () => {
  const reset = () => useTaskStore.setState({ tasks: [] });

  it('drops unticked class work from before the cut-off', () => {
    reset();
    useTaskStore.setState({
      tasks: [
        task({ id: 'a', origin: 'class', dueDate: '2026-09-20', status: 'todo' }),
        task({ id: 'b', origin: 'class', dueDate: '2026-10-05', status: 'todo' }),
      ],
    });
    const n = useTaskStore.getState().clearStaleClassWork('2026-10-01');
    expect(n).toBe(1);
    expect(useTaskStore.getState().tasks.map((t) => t.id)).toEqual(['b']);
  });

  it('never touches the student\'s own tasks, however old', () => {
    reset();
    useTaskStore.setState({
      tasks: [
        task({ id: 'mine', origin: 'manual', dueDate: '2026-01-01', status: 'todo' }),
        task({ id: 'done', origin: 'class', dueDate: '2026-01-01', status: 'completed' }),
      ],
    });
    useTaskStore.getState().clearStaleClassWork('2026-10-01');
    expect(useTaskStore.getState().tasks.map((t) => t.id)).toEqual(['mine']);
  });

  it('keeps class work finished today, and counts what it removes', () => {
    // The cut-off is about *past* work. Work finished today is not past, and the
    // button that calls this counts only unticked items, so deleting a ticked one
    // would remove something the label never mentioned.
    reset();
    useTaskStore.setState({
      tasks: [
        task({ id: 'today', origin: 'class', dueDate: '2026-10-02', status: 'completed' }),
        task({ id: 'old', origin: 'class', dueDate: '2026-09-01', status: 'completed' }),
      ],
    });
    const n = useTaskStore.getState().clearStaleClassWork('2026-10-02');
    expect(n).toBe(1);
    expect(useTaskStore.getState().tasks.map((t) => t.id)).toEqual(['today']);
  });

  it('keeps undated class work, because a recording to watch has no deadline', () => {
    reset();
    useTaskStore.setState({
      tasks: [task({ id: 'v', origin: 'class', dueDate: undefined, status: 'todo' })],
    });
    expect(useTaskStore.getState().clearStaleClassWork('2026-10-01')).toBe(0);
  });
});

/** Commit the drafts the same way the Classes screen does. */
function commitResult(drafts: ReturnType<typeof draftsFromEvents>) {
  return useTaskStore.getState().syncClassWork(
    drafts.map((d) => ({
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
    }))
  );
}
