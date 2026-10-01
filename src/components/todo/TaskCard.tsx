import { memo } from 'react';
import { CalendarClock, CheckSquare, Trash2, ExternalLink, PlayCircle } from 'lucide-react';
import { useTaskStore } from '@/stores/taskStore';
import { usePlannerStore } from '@/stores/plannerStore';
import { useFocusStore } from '@/stores/focusStore';
import { InteractivePriorityBadge } from '@/components/tasks/InteractivePriorityBadge';
import { cn } from '@/lib/utils';
import type { Task } from '@/types';

interface TaskCardProps {
  task: Task;
  compact?: boolean;
}

/**
 * One task.
 *
 * Memoised, because the list can hold a fortnight of class work and a change to
 * one of them should not re-render the rest. Anything that puts a changing value
 * on this component's props therefore re-renders every card, so the class context
 * below is read from the stores rather than passed in.
 */
export const TaskCard = memo(function TaskCard({ task, compact = false }: TaskCardProps) {
  const updateTask = useTaskStore((s) => s.updateTask);
  const deleteTask = useTaskStore((s) => s.deleteTask);
  const commitments = usePlannerStore((s) => s.commitments);
  const setSubject = useFocusStore((s) => s.setSubject);
  const setActiveTask = useFocusStore((s) => s.setActiveTask);
  const toggleFocusMode = useFocusStore((s) => s.toggleFocusMode);

  const fromClass = task.origin === 'class';
  const commitment = task.relatedClassId
    ? commitments.find((c) => c.id === task.relatedClassId)
    : undefined;
  // Read once and passed to the anchor, which is why it is `undefined` rather
  // than null: React will not put an empty href on the page.
  const link = fromClass && task.description ? firstUrl(task.description) ?? undefined : undefined;

  const handleStatusToggle = () => {
    updateTask(task.id, { status: task.status === 'completed' ? 'todo' : 'completed' });
  };

  const startOnThis = () => {
    setSubject(task.category);
    setActiveTask(task.id);
    toggleFocusMode();
  };

  return (
    <div
      className={cn(
        'group p-4 rounded-xl border transition-all duration-200 hover:shadow-lg',
        task.status === 'completed'
          ? 'bg-slate-900/50 border-slate-800 opacity-75'
          : fromClass
            ? 'bg-[#0f2442]/50 border-cyan-900/30 hover:border-cyan-500/50'
            : 'bg-[#0b1a30]/50 border-slate-800 hover:border-slate-600'
      )}
    >
      <div className="flex items-start gap-3">
        <InteractivePriorityBadge task={task as never} />

        <div className="flex-1 min-w-0">
          {/* Where this came from. A class is not a task, so work a class creates
              says which class, and the class itself stays in the planner as the
              recurring thing it is. */}
          {fromClass && (
            <span
              className="inline-flex items-center gap-1 mb-1 px-1.5 py-px rounded text-[9px]
                         bg-cyan-500/12 text-cyan-300/90 border border-cyan-500/20 max-w-full"
              title={
                commitment
                  ? `Part of "${commitment.label}" in your timetable`
                  : 'This work came from a class in your channels'
              }
            >
              <CalendarClock className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{task.relatedClass ?? 'From a class'}</span>
              {commitment && <span className="text-cyan-400/60 shrink-0">· in your week</span>}
            </span>
          )}

          <h4
            className={cn(
              'font-medium truncate transition-all',
              task.status === 'completed' ? 'text-slate-500 line-through' : 'text-white'
            )}
          >
            {task.title}
          </h4>

          {!compact && task.description && (
            <p className="text-sm text-slate-400 mt-1 line-clamp-2 whitespace-pre-line">
              {task.description}
            </p>
          )}

          {task.subtasks && task.subtasks.length > 0 && (
            <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
              <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-blue-600 transition-all duration-500"
                  style={{ width: `${(task.completedSubtasks / task.totalSubtasks) * 100}%` }}
                />
              </div>
              <span>
                {task.completedSubtasks}/{task.totalSubtasks}
              </span>
            </div>
          )}

          {/* Study this, on the subject it belongs to. The whole point of knowing
              which class a piece of work came from is being able to just start it. */}
          {!compact && task.status !== 'completed' && task.category && (
            <button
              onClick={startOnThis}
              className="mt-2.5 inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]
                         font-medium border border-white/10 bg-white/5 text-slate-400
                         hover:text-cyan-300 hover:border-cyan-500/30 hover:bg-cyan-500/10
                         transition-colors"
            >
              <PlayCircle className="h-3 w-3" />
              Study this on {task.category}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
          {fromClass && link && (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              title="Open the link the teacher posted"
              className="p-2 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-cyan-500/10 transition-colors"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <button
            onClick={handleStatusToggle}
            aria-label={task.status === 'completed' ? 'Mark not done' : 'Mark done'}
            className={cn(
              'p-2 rounded-lg transition-colors',
              task.status === 'completed'
                ? 'text-slate-500 hover:text-green-400 hover:bg-green-500/10'
                : 'text-slate-400 hover:text-cyan-400 hover:bg-cyan-500/10'
            )}
          >
            <CheckSquare className="h-4 w-4" />
          </button>
          <button
            onClick={() => deleteTask(task.id)}
            aria-label="Delete task"
            className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
});

/** The first http link in the description, if there is one. */
function firstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/\S+/);
  return m ? m[0] : null;
}
