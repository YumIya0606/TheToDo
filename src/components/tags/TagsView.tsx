import { useCallback, useMemo, useState } from 'react';
import { Hash, Search, Plus, X, Check, Pencil, Trash2, ListTodo, StickyNote } from 'lucide-react';
import { useTaskStore } from '@/stores/taskStore';
import { useNoteStore } from '@/stores/noteStore';
import { useUIStore } from '@/stores/uiStore';
import { PageHeader } from '@/components/common/PageHeader';
import {
  TAG_PALETTE,
  displayTag,
  normaliseTag,
  useTagStore,
} from '@/stores/tagStore';
import { cn } from '@/lib/utils';

/**
 * Tags.
 *
 * Three things were missing and all three mattered: there was no way to *make* a
 * tag, no way to change one, and "View Items" was a button with no handler on it
 * at all — so clicking it did nothing, which is exactly what it looked like.
 *
 * A tag is a string spread across tasks and notes, with a definition — a name and a
 * colour — in its own store. The screen is the only place that knows both, so it
 * is the only place that can rename one everywhere.
 */

interface TagSummary {
  name: string;
  count: number;
  tasks: number;
  notes: number;
  /** True when nothing carries it any more, so it is only a definition. */
  unused: boolean;
}

export function TagsView() {
  const tasks = useTaskStore((s) => s.tasks);
  const notes = useNoteStore((s) => s.notes);
  const setView = useUIStore((s) => s.setView);

  const defined = useTagStore((s) => s.tags);
  const addTag = useTagStore((s) => s.addTag);
  const recolour = useTagStore((s) => s.recolour);
  const renameTag = useTagStore((s) => s.renameTag);
  const removeTag = useTagStore((s) => s.removeTag);

  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [draftColor, setDraftColor] = useState<string>(TAG_PALETTE[0]);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  /**
   * Count from the items, not from the definitions.
   *
   * A tag the channels create — "paper", "theory", "full-syllabus" — is used long
   * before the student defines it, and it still has to appear here. So usage is
   * the union of both, and the definition only decides how it looks.
   */
  const tags = useMemo<TagSummary[]>(() => {
    const map = new Map<string, TagSummary>();
    const bump = (raw: string, field: 'tasks' | 'notes') => {
      const name = normaliseTag(raw);
      if (!name) return;
      const row = map.get(name) ?? { name, count: 0, tasks: 0, notes: 0, unused: true };
      row[field] += 1;
      row.count += 1;
      map.set(name, row);
    };
    for (const t of tasks) for (const tag of t.tags ?? []) bump(tag, 'tasks');
    for (const n of notes) for (const tag of n.tags ?? []) bump(tag, 'notes');
    // Defined tags with nothing on them still belong on the screen, or a tag
    // created for later would vanish the moment you looked away.
    for (const d of defined) if (!map.has(d.name)) map.set(d.name, { name: d.name, count: 0, tasks: 0, notes: 0, unused: true });

    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [tasks, notes, defined]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter((t) => t.name.includes(q));
  }, [tags, search]);

  const create = () => {
    const name = normaliseTag(draft);
    if (!name) return;
    if (tags.some((t) => t.name === name)) {
      setMsg(`#${name} already exists.`);
      setAdding(false);
      setDraft('');
      return;
    }
    addTag(name, draftColor);
    setDraft('');
    setAdding(false);
    setOpen(name);
    setMsg(`Created #${name}. Use it from any task or note.`);
  };

  const saveRename = () => {
    if (!editing) return;
    const from = editing;
    const to = normaliseTag(editName);
    if (!to || to === from) {
      setEditing(null);
      return;
    }

    // Sweep the items. The store holds the definition; the usage lives on tasks and
    // notes, and a rename that only moved the definition would leave every item
    // still carrying the old name.
    let swept = 0;
    useTaskStore.setState((state) => ({
      tasks: state.tasks.map((t) => {
        if (!(t.tags ?? []).some((tag) => normaliseTag(tag) === from)) return t;
        swept += 1;
        return { ...t, tags: uniqueTags((t.tags ?? []).map((tag) => (normaliseTag(tag) === from ? to : tag))) };
      }),
    }));
    useNoteStore.setState((state) => ({
      notes: state.notes.map((n) => {
        if (!(n.tags ?? []).some((tag) => normaliseTag(tag) === from)) return n;
        swept += 1;
        return { ...n, tags: uniqueTags((n.tags ?? []).map((tag) => (normaliseTag(tag) === from ? to : tag))) };
      }),
    }));
    renameTag(from, to);

    setMsg(
      swept
        ? `Renamed #${from} to #${to} · ${swept} item${swept === 1 ? '' : 's'} updated.`
        : `Renamed #${from} to #${to}.`
    );
    setEditing(null);
    setOpen(to);
  };

  const colorOf = (name: string) => useTagStore.getState().colorFor(name);

  const openItems = useCallback(
    (name: string) => {
      const clean = normaliseTag(name);
      return {
        tasks: tasks.filter((t) => (t.tags ?? []).some((tag) => normaliseTag(tag) === clean)),
        notes: notes.filter((n) => (n.tags ?? []).some((tag) => normaliseTag(tag) === clean)),
      };
    },
    [tasks, notes]
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <PageHeader title="Tags" subtitle="Every label in use, and the ones you have made yourself." />

      {/* Create + search */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tags…"
            aria-label="Search tags"
            className="w-full rounded-xl border border-cyan-900/30 bg-[#0f2442]/50 px-4 py-2.5 pl-11 text-sm
                       text-white placeholder-slate-500 focus:border-cyan-500/50 focus:outline-none transition-colors"
          />
        </div>

        {!adding ? (
          <button
            onClick={() => setAdding(true)}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-cyan-500/15 text-cyan-300
                       text-xs font-semibold border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" /> New tag
          </button>
        ) : (
          <div className="flex-1 min-w-[300px] flex flex-wrap items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/[0.06] p-2.5">
            <div className="relative flex-1 min-w-[150px]">
              <Hash className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') create();
                  if (e.key === 'Escape') {
                    setAdding(false);
                    setDraft('');
                  }
                }}
                placeholder="revision, mock-paper, english…"
                aria-label="New tag name"
                className="w-full bg-transparent pl-7 pr-2 py-1 text-sm text-white placeholder-slate-500 outline-none"
              />
            </div>
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Tag colour">
              {TAG_PALETTE.map((c) => (
                <button
                  key={c}
                  onClick={() => setDraftColor(c)}
                  role="radio"
                  aria-checked={draftColor === c}
                  aria-label={`Colour ${c.replace(/from-| to-/g, ' to ')}`}
                  className={cn(
                    'h-5 w-5 rounded-md bg-gradient-to-br transition-transform',
                    c,
                    draftColor === c ? 'ring-2 ring-white scale-110' : 'hover:scale-105'
                  )}
                />
              ))}
            </div>
            <button
              onClick={create}
              disabled={!draft.trim()}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-200
                         text-xs font-semibold border border-cyan-500/30 hover:bg-cyan-500/30
                         transition-colors disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" /> Create
            </button>
            <button
              onClick={() => {
                setAdding(false);
                setDraft('');
              }}
              aria-label="Cancel"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {msg && (
        <p className="text-[11.5px] px-3 py-2 rounded-lg bg-emerald-500/10 text-emerald-200 border border-emerald-500/20">
          {msg}
        </p>
      )}

      {visible.length === 0 ? (
        <div className="text-center py-20">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-slate-800/50 mb-4">
            <Hash className="h-8 w-8 text-slate-600" />
          </div>
          <h3 className="text-lg font-medium text-white mb-2">
            {tags.length === 0 ? 'No tags yet' : 'Nothing matches'}
          </h3>
          <p className="text-slate-500 text-sm">
            {tags.length === 0
              ? 'Make one with New tag, or add tags to a task or a note and it appears here.'
              : 'Try a different word.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((tag) => {
            const color = colorOf(tag.name);
            const isOpen = open === tag.name;
            const items = isOpen ? openItems(tag.name) : null;
            const isEditing = editing === tag.name;

            return (
              <div
                key={tag.name}
                className={cn(
                  'group relative rounded-2xl border bg-[#0f2442]/40 p-5 transition-colors',
                  isOpen ? 'border-cyan-500/40' : 'border-cyan-900/20 hover:border-cyan-500/30'
                )}
              >
                <div
                  className={cn(
                    'absolute top-0 right-0 w-24 h-24 bg-gradient-to-br opacity-10 rounded-bl-full pointer-events-none',
                    color
                  )}
                />

                <div className="relative z-10">
                  <div className="flex items-start justify-between mb-3">
                    <div className={cn('p-2.5 rounded-xl bg-gradient-to-br', color)}>
                      <Hash className="h-5 w-5 text-white drop-shadow-md" />
                    </div>
                    <span
                      className={cn(
                        'px-2.5 py-1 rounded-full text-[11px] font-semibold border',
                        tag.count === 0
                          ? 'bg-slate-800/60 text-slate-500 border-slate-700'
                          : 'bg-slate-800/80 text-slate-300 border-slate-700'
                      )}
                    >
                      {tag.count} {tag.count === 1 ? 'item' : 'items'}
                    </span>
                  </div>

                  {isEditing ? (
                    <input
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveRename();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                      onBlur={saveRename}
                      aria-label={`Rename ${displayTag(tag.name)}`}
                      className="w-full bg-white/5 border border-cyan-500/40 rounded-lg px-2 py-1
                                 text-base font-bold text-white outline-none mb-1"
                    />
                  ) : (
                    <h3 className="text-lg font-bold text-white mb-1 tracking-tight break-all">
                      {displayTag(tag.name)}
                    </h3>
                  )}

                  <p className="text-[11.5px] text-slate-500">
                    {tag.count === 0
                      ? 'Not on anything yet'
                      : `${tag.tasks} task${tag.tasks === 1 ? '' : 's'} · ${tag.notes} note${
                          tag.notes === 1 ? '' : 's'
                        }`}
                  </p>

                  {/* What it looks like. `shrink-0` matters: the swatches are flex
                      children with no basis, so at a high interface scale (or a
                      narrow window) they were squeezed to 5px wide click targets. */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Change colour">
                    {TAG_PALETTE.map((c) => (
                      <button
                        key={c}
                        onClick={() => recolour(tag.name, c)}
                        role="radio"
                        aria-checked={color === c}
                        aria-label={`Make ${displayTag(tag.name)} this colour`}
                        className={cn(
                          'h-5 w-5 shrink-0 rounded bg-gradient-to-br transition-transform',
                          c,
                          color === c ? 'ring-2 ring-white scale-110' : 'hover:scale-110'
                        )}
                      />
                    ))}
                  </div>

                  <div className="mt-4 pt-3.5 border-t border-cyan-900/20 flex items-center justify-between gap-2">
                    <button
                      onClick={() => setOpen(isOpen ? null : tag.name)}
                      disabled={tag.count === 0}
                      aria-expanded={isOpen}
                      className="text-[11.5px] font-medium text-cyan-400 hover:text-cyan-300
                                 transition-colors disabled:text-slate-600 disabled:cursor-not-allowed"
                      title={tag.count === 0 ? 'Nothing carries this tag yet' : undefined}
                    >
                      {isOpen ? 'Hide items' : `View ${tag.count} item${tag.count === 1 ? '' : 's'}`} →
                    </button>
                    <div className="flex items-center gap-0.5">
                      <button
                        onClick={() => {
                          setEditing(tag.name);
                          setEditName(tag.name);
                        }}
                        aria-label={`Rename ${displayTag(tag.name)}`}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-white/5 transition-colors"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          removeTag(tag.name);
                          if (open === tag.name) setOpen(null);
                          setMsg(`Removed the definition of ${displayTag(tag.name)}.`);
                        }}
                        aria-label={`Remove ${displayTag(tag.name)}`}
                        title="Remove the tag definition. Anything still using it keeps working."
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* The thing that used to do nothing at all. */}
                {items && (
                  <div className="relative z-10 mt-3 pt-3 border-t border-cyan-900/20 space-y-1.5 max-h-56 overflow-y-auto">
                    {items.tasks.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => setView('list')}
                        className="w-full flex items-start gap-2 text-left px-2 py-1.5 rounded-lg
                                   hover:bg-white/5 transition-colors group/item"
                      >
                        <ListTodo className="h-3.5 w-3.5 text-cyan-400/70 shrink-0 mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              'block text-[12px] truncate',
                              t.status === 'completed' ? 'text-slate-500 line-through' : 'text-slate-200'
                            )}
                          >
                            {t.title}
                          </span>
                          {t.dueDate && (
                            <span className="block text-[10px] text-slate-500">{t.dueDate}</span>
                          )}
                        </span>
                      </button>
                    ))}
                    {items.notes.map((n) => (
                      <button
                        key={n.id}
                        onClick={() => setView('notes')}
                        className="w-full flex items-start gap-2 text-left px-2 py-1.5 rounded-lg
                                   hover:bg-white/5 transition-colors"
                      >
                        <StickyNote className="h-3.5 w-3.5 text-amber-400/70 shrink-0 mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12px] text-slate-200 truncate">{n.title}</span>
                          {n.folder && (
                            <span className="block text-[10px] text-slate-500">{n.folder}</span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Case-insensitive de-duplication, so #Physics and #physics do not both survive. */
function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const key = normaliseTag(t);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}
