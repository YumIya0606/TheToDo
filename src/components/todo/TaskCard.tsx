import { memo } from 'react';
import { CalendarClock, CheckSquare, Trash2, ExternalLink, PlayCircle } from 'lucide-react';
import { useTaskStore } from '@/stores/taskStore';
import { useUIStore } from '@/stores/uiStore';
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
  const openTaskModal = useUIStore((s) => s.openTaskModal);
  const setSubject = useFocusStore((s) => s.setSubject);
  const setActiveTask = useFocusStore((s) => s.setActiveTask);
  const toggleFocusMode = useFocusStore((s) => s.toggleFocusMode);

  const fromClass = task.origin === 'class';
  const commitment = task.relatedClassId
    ? commitments.find((c) => c.id === task.relatedClassId)
    : undefined;

  /**
   * The class name, once.
   *
   * Imported work is titled `<class> — <what to do>` *and* carries the class in
   * its chip, so the list printed "2027 Physics Paper 02 — Attempt the paper"
   * directly above a chip reading "2027 Physics Paper 02". The chip is the right
   * place for provenance, so the prefix comes off the heading.
   */
  const heading = fromClass && task.relatedClass && task.title.startsWith(task.relatedClass + ' — ')
    ? task.title.slice(task.relatedClass.length + 3)
    : task.title;

  /**
   * Links are shown as chips, not as raw text in the note.
   *
   * The description used to end with the bare URL, so a paper card read
   * "Attempt all questions. https://zoom.us/j/1" and the line clamp turned the
   * URL into a stray "…". A student wants a button, not an address.
   */
  const note = fromClass ? stripUrls(task.description) : (task.description ?? '');
  const links = fromClass ? linksIn(task.description) : [];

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
              className="inline-flex items-center gap-1 mb-1 px-1.5 py-px rounded text-[10px]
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

          {/* Two lines in a narrow column, one in a wide list. A kanban lane is about
              a third of the width, so a single-line ellipsis cut 'Attempt the paper'
              down to 'Attempt the p' — the card showed that a task existed without
              saying what it was. */}
          {/* The title is the way in.
              A task could not be opened from the list or the board at all: the only
              door was the command palette, and its subtasks live in the edit sheet.
              Clicking the words is what everyone tries first. */}
          <button
            type="button"
            onClick={() => openTaskModal(task.id)}
            title={`Open "${task.title}"`}
            aria-label={`Open ${task.title}`}
            className={cn(
              'block w-full text-left font-medium transition-all hover:underline decoration-slate-600 underline-offset-2',
              compact ? 'line-clamp-2 leading-snug' : 'truncate',
              task.status === 'completed' ? 'text-slate-500 line-through' : 'text-white'
            )}
          >
            {heading}
          </button>

          {!compact && note && (
            <p className="text-sm text-slate-400 mt-1 line-clamp-2 whitespace-pre-line">
              {note}
            </p>
          )}

          {!compact && links.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {links.map((url) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  title={url}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium
                             border border-cyan-500/25 bg-cyan-500/10 text-cyan-300
                             hover:bg-cyan-500/20 hover:border-cyan-400/40 transition-colors max-w-[220px]"
                >
                  <ExternalLink className="h-3 w-3 shrink-0" />
                  <span className="truncate">{linkLabel(url)}</span>
                </a>
              ))}
            </div>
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

        {/* The tick is always visible: ticking things off is the whole point of a to-do
            list, and it used to appear only on hover. Delete can stay on hover — it is
            the one action here that cannot be undone by doing it again. */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={handleStatusToggle}
            aria-label={task.status === 'completed' ? 'Mark not done' : 'Mark done'}
            title={task.status === 'completed' ? 'Mark not done' : 'Mark done'}
            className={cn(
              'p-2 rounded-lg transition-colors',
              task.status === 'completed'
                ? 'text-green-400 hover:text-slate-400 hover:bg-slate-500/10'
                : 'text-slate-500 hover:text-green-400 hover:bg-green-500/10'
            )}
          >
            <CheckSquare className="h-4 w-4" />
          </button>
          <button
            onClick={() => deleteTask(task.id)}
            aria-label="Delete task"
            title="Delete task"
            className="p-2 rounded-lg text-slate-500 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-400 hover:bg-red-500/10 transition-all"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
});

/** Every link the teacher posted, in the order they were said. */
export function linksIn(text: string | undefined): string[] {
  if (!text) return [];
  const found = text.match(/https?:\/\/\S+/g) ?? [];
  // Trailing punctuation belongs to the sentence, not to the address.
  return [...new Set(found.map((u) => u.replace(/[),.;]+$/, '')))];
}

/**
 * The note without the addresses in it.
 *
 * Collapses the blank lines the removal leaves behind, so a description that was
 * only a link becomes empty instead of rendering an empty paragraph.
 */
export function stripUrls(text: string | undefined): string {
  if (!text) return '';
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]+"$/gm, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A short, human name for a link: the service, then what it is. */
function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (/youtu\.?be/.test(host)) return 'YouTube recording';
    if (/zoom/.test(host)) return 'Zoom link';
    if (/drive\.google/.test(host)) return 'Google Drive';
    if (/t\.me/.test(host)) return 'Telegram post';
    if (/\.pdf$/i.test(u.pathname)) return 'PDF paper';
    return host;
  } catch {
    return 'Link';
  }
}
