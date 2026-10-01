import { useState } from 'react';
import { Users, Wrench } from 'lucide-react';
import { engine } from '@/lib/engine';
import { cn } from '@/lib/utils';

/**
 * One of the tuition channels is an open group, not a plain channel.
 *
 * Its announcements sit in the same stream as students talking to each other, and
 * Telegram tells them apart by who sent them: a post made "as the group" has the
 * group as its sender, and a chat message has the person. The engine now records
 * that and ignores anything a member wrote, so a question in the chat is never read
 * as a timetable.
 *
 * The messages already fetched before that was possible cannot be told apart
 * without re-reading them, so this is the button that does that. It is separate, and
 * labelled, because it is the one action here that removes stored messages — and it
 * only ever removes ones the engine itself judged was not an announcement.
 */
export function GroupChatterNote({ onChanged }: { onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    removed: number;
    alreadyFlagged: number;
    notes: string[];
    classes: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await engine.refreshGroups();
      setResult(r);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
      <div className="flex items-start gap-2.5">
        <Users className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-100">Group chatter</p>
          <p className="text-[11.5px] text-slate-500 mt-0.5 leading-relaxed">
            One channel is an open group, so members&apos; messages arrive alongside the
            announcements. Anything a member wrote is now ignored. Messages read before
            that was possible can be cleared by re-reading the channels.
          </p>
        </div>
      </div>

      <button
        onClick={run}
        disabled={busy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 text-slate-200 text-xs
                   font-medium border border-white/15 hover:bg-white/10 transition-colors disabled:opacity-50"
      >
        <Wrench className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />
        {busy ? 'Re-reading the channels…' : 'Re-read and clear chatter'}
      </button>

      {error && (
        <p className="text-[11px] px-2.5 py-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 text-rose-200">
          {error}
        </p>
      )}

      {result && (
        <p className="text-[11px] px-2.5 py-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-200 space-y-0.5">
          <span className="block">
            Removed {result.removed} member message{result.removed === 1 ? '' : 's'}
            {result.alreadyFlagged ? ` (${result.alreadyFlagged} already known)` : ''} ·{' '}
            {result.classes} classes now.
          </span>
          {result.notes.length > 0 && (
            <span className="block text-emerald-200/70 text-[10.5px]">
              {result.notes.join(' · ')}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
