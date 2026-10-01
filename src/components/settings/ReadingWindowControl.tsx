import { useCallback, useEffect, useState } from 'react';
import { CalendarRange, Check } from 'lucide-react';
import { engine, engineAlive, type ReadingWindow } from '@/lib/engine';
import { cn } from '@/lib/utils';

/**
 * How much history is worth understanding.
 *
 * A free AI tier cannot read a year of channel history. Trying to is what made the
 * app unusable: the backlog grew past 800 messages, every run got slower, and the
 * announcement that actually mattered — tonight's paper — sat behind weeks of noise
 * nobody needed read.
 *
 * So the engine only *understands* a recent window, a week by default. The messages
 * themselves are never deleted, so widening this reads the older ones immediately
 * without re-fetching anything.
 */

const PRESETS = [
  { days: 1, label: 'Today', hint: 'just today' },
  { days: 3, label: '3 days', hint: 'a short catch-up' },
  { days: 7, label: '7 days', hint: 'this week' },
  { days: 14, label: '2 weeks', hint: 'a fortnight' },
  { days: 30, label: 'A month', hint: 'only on a good connection' },
];

export function ReadingWindowControl({ onChanged }: { onChanged: () => void }) {
  const [window_, setWindow] = useState<ReadingWindow | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [down, setDown] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!(await engineAlive())) {
      setDown('The reading engine is not running, so there is no window to change yet.');
      return;
    }
    setDown(null);
    try {
      setWindow(await engine.readingWindow());
    } catch (e) {
      setDown((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = async (days: number) => {
    setBusy(days);
    setNote(null);
    try {
      const r = await engine.setReadingWindow(days);
      setWindow(r);
      setNote({ tone: 'ok', text: r.note });
      onChanged();
    } catch (e) {
      setNote({ tone: 'bad', text: (e as Error).message });
      // Re-read rather than guess: a failed change may still have applied.
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (down) {
    return (
      <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-4 text-[12px] text-amber-200/80">
        {down}
      </div>
    );
  }

  if (!window_) {
    return <div className="h-28 panel shimmer relative overflow-hidden rounded-xl" />;
  }

  const done = window_.inWindow - window_.pending;

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3.5">
      <div className="flex items-start gap-2.5">
        <CalendarRange className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-100">How much to understand</p>
          <p className="text-[11.5px] text-slate-500 mt-0.5 leading-relaxed">
            Only this much is sent to the AI. Older messages stay on this machine and are read
            instantly if you widen it — nothing is deleted, and nothing is re-fetched.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => {
          const on = window_.days === p.days;
          return (
            <button
              key={p.days}
              onClick={() => choose(p.days)}
              disabled={busy !== null}
              title={p.hint}
              className={cn(
                'flex flex-col items-start px-2.5 py-1.5 rounded-lg border text-left transition-colors disabled:opacity-50',
                on
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                  : 'bg-white/[0.02] border-white/10 text-slate-400 hover:border-white/20 hover:text-slate-200'
              )}
            >
              <span className="text-[11.5px] font-medium flex items-center gap-1">
                {on && <Check className="h-3 w-3" />}
                {p.label}
              </span>
              <span className="text-[9.5px] opacity-60">{p.hint}</span>
            </button>
          );
        })}
      </div>

      {/* The point of the whole control: a job with a visible size and an end. */}
      <div className="rounded-lg bg-black/25 border border-white/8 px-3 py-2.5 space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[11.5px] tabular-nums">
          <span className="text-slate-300">
            <span className="text-white font-semibold">{window_.pending}</span> to read
          </span>
          <span className="text-slate-500">
            of {window_.inWindow} in the last {window_.days} day
            {window_.days === 1 ? '' : 's'}
          </span>
          {done > 0 && <span className="text-emerald-400">{done} already understood</span>}
          {window_.outOfWindow > 0 && (
            <span className="text-slate-600">{window_.outOfWindow} older kept unread</span>
          )}
        </div>

        {window_.inWindow > 0 && (
          <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400"
              style={{ width: `${Math.round((done / window_.inWindow) * 100)}%` }}
            />
          </div>
        )}

        <p className="text-[10.5px] text-slate-600">
          {window_.from} → {window_.to}
          {window_.oldestKept && ` · history on file from ${window_.oldestKept}`}
        </p>
      </div>

      <p className="text-[11px] text-slate-500 leading-relaxed">
        {window_.pending === 0 ? (
          <span className="text-emerald-300">
            Everything in the window is understood. Press Fetch new to pick up today&apos;s messages.
          </span>
        ) : (
          <>
            Press <strong className="text-slate-300">Understand</strong> and it works through them
            oldest first. Stop whenever you like — it picks up exactly where it left off next time,
            so opening the app again never starts over.
          </>
        )}
      </p>

      {note && (
        <p
          className={cn(
            'text-[11px] px-2.5 py-1.5 rounded-lg border',
            note.tone === 'ok'
              ? 'bg-emerald-500/10 text-emerald-200 border-emerald-500/20'
              : 'bg-rose-500/10 text-rose-200 border-rose-500/20'
          )}
        >
          {note.text}
        </p>
      )}
    </div>
  );
}
