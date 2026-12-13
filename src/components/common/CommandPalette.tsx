import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Search,
  X,
  Plus,
  FileText,
  CalendarClock,
  Target,
  NotebookPen,
  BookOpen,
  Play,
  Radio,
  Tag,
  Terminal,
  Settings,
  LayoutDashboard,
  ListTodo,
} from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';
import { useDismissOnOutside } from '@/lib/useDismiss';

/**
 * Ctrl+K: create something, or go somewhere.
 *
 * Three things were wrong with this. The search box promised "type a command or
 * search" and was an uncontrolled input with no state, so typing filtered nothing
 * and Enter did nothing — a promise the input could not keep. Ctrl+K also opened on
 * top of whatever else was open, and choosing "Create Task" while a task was being
 * edited silently discarded the edit. And it covered five of the fourteen places the
 * app can go.
 *
 * The list is the single source, so filtering, Enter and the buttons cannot
 * disagree.
 */
type Command = {
  section: 'Create' | 'Go to';
  label: string;
  icon: typeof Plus;
  keywords: string;
  run: () => void;
};

export function CommandPalette() {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const openTaskModal = useUIStore((s) => s.openTaskModal);
  const openNoteModal = useUIStore((s) => s.openNoteModal);
  const openDiaryModal = useUIStore((s) => s.openDiaryModal);
  const openUniversalModal = useUIStore((s) => s.openUniversalModal);
  const setView = useUIStore((s) => s.setView);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery('');
    setActive(0);
  }, []);

  const commands: Command[] = useMemo(
    () => [
      { section: 'Create', label: 'New task', icon: Plus, keywords: 'todo add task', run: () => openUniversalModal() },
      { section: 'Create', label: 'New note', icon: FileText, keywords: 'write note markdown', run: () => openNoteModal() },
      { section: 'Create', label: 'New diary entry', icon: NotebookPen, keywords: 'journal diary write', run: () => openDiaryModal() },

      { section: 'Go to', label: 'Overview', icon: LayoutDashboard, keywords: 'dashboard home today', run: () => setView('dashboard') },
      { section: 'Go to', label: 'Task list', icon: ListTodo, keywords: 'tasks list everything', run: () => setView('list') },
      { section: 'Go to', label: 'Kanban board', icon: ListTodo, keywords: 'kanban board columns', run: () => setView('kanban') },
      { section: 'Go to', label: 'Matrix', icon: Target, keywords: 'matrix urgent important eisenhower', run: () => setView('matrix') },
      { section: 'Go to', label: 'Study planner', icon: CalendarClock, keywords: 'planner timetable week', run: () => setView('planner') },
      { section: 'Go to', label: 'Classes', icon: Radio, keywords: 'classes channels tuition schedule', run: () => setView('classes') },
      { section: 'Go to', label: 'Boosters', icon: Play, keywords: 'boosters episodes videos speed theory', run: () => setView('boosters') },
      { section: 'Go to', label: 'Notes', icon: FileText, keywords: 'notes library', run: () => setView('notes') },
      { section: 'Go to', label: 'Diary', icon: BookOpen, keywords: 'diary journal', run: () => setView('diary') },
      { section: 'Go to', label: 'SilentBoy', icon: BookOpen, keywords: 'silentboy writing focus', run: () => setView('silentboy') },
      { section: 'Go to', label: 'Tags', icon: Tag, keywords: 'tags labels', run: () => setView('tags') },
      { section: 'Go to', label: 'Automation', icon: Terminal, keywords: 'automation scripts run', run: () => setView('automation') },
      { section: 'Go to', label: 'Settings', icon: Settings, keywords: 'settings preferences backup', run: () => setView('settings') },
    ],
    [openTaskModal, openNoteModal, openDiaryModal, openUniversalModal, setView]
  );

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) =>
      `${c.label} ${c.keywords}`.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        const ui = useUIStore.getState();
        // Never open on top of a form. The palette used to appear above an open
        // editor and steal its keystrokes, and its actions could then discard the
        // edit underneath.
        const blocked =
          ui.isTaskModalOpen || ui.isNoteModalOpen || ui.isDiaryModalOpen ||
          ui.isAutomationModalOpen || ui.isUniversalModalOpen;
        if (blocked) return;
        setIsOpen((open) => {
          if (open) setQuery('');
          return !open;
        });
      }
    };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);

  // Escape and an outside click both close it.
  const ref = useDismissOnOutside<HTMLDivElement>(isOpen, close);

  useEffect(() => {
    setActive(0);
  }, [query]);

  // Keep the highlighted row in view when moving with the keyboard.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, isOpen]);

  if (!isOpen) return null;

  const run = (i: number) => {
    const c = matches[i];
    if (!c) return;
    close();
    c.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(active);
    }
  };

  let lastSection: string | null = null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-start justify-center pt-[18vh] p-4"
      onClick={close}
    >
      <div
        ref={ref}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[#0b1a30] border border-white/12 rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="flex items-center border-b border-white/10 px-4">
          <Search className="h-4 w-4 text-slate-400 mr-3 shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search a command…"
            aria-label="Search commands"
            className="w-full bg-transparent py-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            onClick={close}
            aria-label="Close command palette"
            className="p-1.5 -m-1 rounded text-slate-400 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-1.5 custom-scrollbar">
          {matches.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12.5px] text-slate-400">
              Nothing matches “{query}”.
            </p>
          ) : (
            matches.map((c, i) => {
              const Icon = c.icon;
              const header = c.section !== lastSection ? c.section : null;
              lastSection = c.section;
              return (
                <div key={c.section + c.label}>
                  {header && (
                    <p className="px-3 pt-2.5 pb-1 text-[10px] uppercase tracking-widest text-slate-500">
                      {header}
                    </p>
                  )}
                  <button
                    data-active={i === active}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => run(i)}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-left transition-colors ${
                      i === active ? 'bg-cyan-500/15 text-cyan-100' : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${i === active ? 'text-cyan-300' : 'text-slate-400'}`} />
                    {c.label}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-white/10 px-3 py-2 flex items-center gap-3 text-[10.5px] text-slate-500">
          <span><kbd className="px-1 rounded bg-white/5">↑↓</kbd> move</span>
          <span><kbd className="px-1 rounded bg-white/5">↵</kbd> run</span>
          <span><kbd className="px-1 rounded bg-white/5">esc</kbd> close</span>
          <span className="ml-auto">{matches.length} command{matches.length === 1 ? '' : 's'}</span>
        </div>
      </div>
    </div>
  );
}
