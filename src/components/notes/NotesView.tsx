import { useMemo, useState } from 'react';
import { FileText, Plus, Search, FolderOpen, Trash2 } from 'lucide-react';
import { showInAppToast } from '../common/InAppToast';
import { useUIStore } from '@/stores/uiStore';
import { useNoteStore } from '@/stores/noteStore';
import { Card } from '../ui/Button';
import { PageHeader } from '../common/PageHeader';
import { htmlToText } from '@/lib/utils';

/**
 * Every note, newest first, with a search that actually looks at what is written.
 *
 * Two things were wrong here and both were invisible to a typecheck:
 *
 * The preview printed the note's stored HTML, so every card opened with a line of
 * markup (`<p>SHM: T = 2&pi;…</p>`) instead of the note. A note whose title was
 * written with an em dash also read `&mdash;`, because an entity in a title is the
 * same mistake in a different place.
 *
 * And with no notes at all the screen was a search box floating in an empty
 * grid — no sentence, no button, nothing to tell you whether that was empty or
 * broken. Every other screen has an empty state; this one forgot.
 */
export function NotesView() {
  const openNoteModal = useUIStore((s) => s.openNoteModal);
  const notes = useNoteStore((s) => s.notes);
  const deleteNote = useNoteStore((s) => s.deleteNote);
  const [searchQuery, setSearchQuery] = useState('');
  /**
   * A note could never be deleted.
   *
   * The only bin in the codebase lived in NoteTree, which nothing renders — so the
   * one screen that lists notes had no way to remove one, and deleting a duplicated
   * or wrong note meant clearing app data. The bin is here now, and it asks in place
   * rather than through a browser confirm, like the automation screen does.
   */
  const [confirming, setConfirming] = useState<string | null>(null);

  const sorted = useMemo(
    () => [...notes].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [notes]
  );

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((note) => {
      // Search the text the student can see, not the markup around it.
      const body = htmlToText(note.content).toLowerCase();
      return (
        note.title.toLowerCase().includes(q) ||
        body.includes(q) ||
        (note.folder ?? '').toLowerCase().includes(q) ||
        note.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [sorted, searchQuery]);

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <PageHeader
        title="Notes"
        subtitle="Organize your thoughts, code snippets, and study materials"
      />

      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notes…"
            aria-label="Search notes"
            className="w-full rounded-lg border border-cyan-900/50 bg-[#060f1c] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 outline-none"
          />
        </div>
        <button
          onClick={() => openNoteModal()}
          className="px-4 py-2.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-medium text-sm hover:from-cyan-400 hover:to-blue-500 transition-all shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          New Note
        </button>
      </div>

      {filteredNotes.length === 0 ? (
        <div className="py-20 text-center">
          <FileText className="h-10 w-10 mx-auto text-slate-700 mb-4" />
          <h3 className="text-base font-medium text-white mb-1.5">
            {notes.length === 0 ? 'No notes yet' : 'Nothing matches that'}
          </h3>
          <p className="text-sm text-slate-400 max-w-sm mx-auto mb-5 leading-relaxed">
            {notes.length === 0
              ? 'Formulas, corrections, a worked solution you keep forgetting — write it once and search it later.'
              : 'Try a shorter word, or a tag like #formula.'}
          </p>
          {notes.length === 0 && (
            <button
              onClick={() => openNoteModal()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium
                         bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors"
            >
              <Plus className="h-4 w-4" /> Write your first note
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredNotes.map((note) => {
            const body = htmlToText(note.content);
            return (
              <div key={note.id} onClick={() => openNoteModal(note.id)} className="cursor-pointer">
                <Card className="p-6 h-full hover:border-cyan-500/50 transition-all group flex flex-col">
                  <div className="flex items-start justify-between mb-3">
                    <FileText className="h-5 w-5 text-cyan-500 group-hover:text-cyan-400 transition-colors" />
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-400">
                        {new Date(note.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                      {confirming === note.id ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteNote(note.id);
                            setConfirming(null);
                            showInAppToast('Note deleted');
                          }}
                          aria-label={`Confirm deleting ${htmlToText(note.title)}`}
                          className="text-[11px] px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 transition-colors"
                        >
                          Delete
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirming(note.id);
                          }}
                          aria-label={`Delete ${htmlToText(note.title)}`}
                          title="Delete this note"
                          className="p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-rose-300 hover:bg-rose-500/10 transition-all"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <h3 className="text-lg font-semibold text-white mb-2 group-hover:text-cyan-300 transition-colors">
                    {htmlToText(note.title)}
                  </h3>
                  <p className="text-sm text-slate-400 line-clamp-3 mb-4 whitespace-pre-line flex-1">
                    {body || 'Empty note'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {note.folder && note.folder !== 'General' && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded bg-white/5 text-slate-300 border border-white/10">
                        <FolderOpen className="h-3 w-3" />
                        {note.folder}
                      </span>
                    )}
                    {note.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="text-[10px] px-2 py-1 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </Card>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
