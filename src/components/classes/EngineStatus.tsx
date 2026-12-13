import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Square, CheckCircle2, Clock } from 'lucide-react';
import { engine, engineAlive, type ReadingWindow } from '@/lib/engine';
import { useEngineBoot, useEngineRetry } from '@/lib/useEngineAutostart';
import { notify } from '@/lib/notify';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * What the reading engine is doing right now, and a way to stop it.
 *
 * The engine reads a few messages a minute on a free tier, so a run takes a while,
 * and until this existed that wait was completely invisible: the app looked
 * identical whether the engine was working, finished or had never started. "Is the
 * engine running?" was a fair question with no answer anywhere on screen.
 *
 * So this shows the real numbers — done, total, rate, estimate — and a stop that
 * works whether it caught a fetch or an understanding run. Stopping never discards
 * anything already read, and says so, because a button that looks destructive should
 * not be.
 *
 * It also re-reads the schedule when a run finishes. The engine publishes its own
 * export at the end of every run, so the Classes screen is never a step behind.
 */

export interface AnalysisProgressShape {
  running: boolean;
  total: number;
  processed: number;
  ok: number;
  failed: number;
  rateLimited: number;
  remaining: number;
  perMinute: number;
  etaSeconds: number;
  connection: string | null;
  model: string | null;
  problem: string | null;
  lastMessage: string | null;
  waiting: number;
}

const POLL_MS = 2000;

function eta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const m = Math.round(seconds / 60);
  if (m < 1) return 'less than a minute left';
  if (m < 60) return `about ${m} minute${m === 1 ? '' : 's'} left`;
  return `about ${Math.round(m / 60)} hour${Math.round(m / 60) === 1 ? '' : 's'} left`;
}

export function EngineStatus({
  onFinished,
  compact = false,
}: {
  /** Called after a run ends, so the caller can re-read the schedule. */
  onFinished?: () => void;
  compact?: boolean;
}) {
  const [up, setUp] = useState<boolean | null>(null);
  const [progress, setProgress] = useState<AnalysisProgressShape | null>(null);
  const [window_, setWindow] = useState<ReadingWindow | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);

  /**
   * What the engine is doing about starting, and the button to try again.
   *
   * `App` owns starting it, because it is the only component mounted on every
   * screen; this panel owns showing what happened. Sharing one module-level state
   * beats drilling it through ChannelsPanel and Settings separately, and beats the
   * panel claiming the engine is "starting" when the app already tried and failed.
   */
  const boot = useEngineBoot();
  const retry = useEngineRetry();
  const attempted = boot.state !== 'idle' && boot.state !== 'starting';
  const failedReason = boot.state === 'failed' ? boot.reason : null;

  /**
   * Keep asking after a failed start.
   *
   * A student who fixes the obvious thing — starts Node, frees a port — should not
   * have to restart the app. Slow, and only while it has failed, so a launch that is
   * genuinely in progress is never interrupted.
   */
  useEffect(() => {
    if (boot.state !== 'failed') return;
    const id = window.setInterval(() => {
      void engineAlive().then((alive) => {
        if (alive) retry();
      });
    }, 5000);
    return () => window.clearInterval(id);
  }, [boot.state, retry]);

  /** The last state that was "running", so the end of a run can be noticed once. */
  const wasRunning = useRef(false);
  /** Set when a run has just ended, so the effect below reports it exactly once. */
  const announced = useRef(false);

  const poll = useCallback(async () => {
    if (!(await engineAlive())) {
      setUp(false);
      setProgress(null);
      return;
    }
    setUp(true);
    try {
      const [a, s] = await Promise.all([engine.analysis(), engine.state()]);
      setProgress(a as AnalysisProgressShape);
      if (s?.readingWindow) setWindow(s.readingWindow);
    } catch {
      // A failed poll is not worth a message; the next one is two seconds away.
    }
  }, []);

  useEffect(() => {
    void poll();
    const id = window.setInterval(() => void poll(), POLL_MS);
    return () => window.clearInterval(id);
  }, [poll]);

  /**
   * Notice a run ending, and say so.
   *
   * Without this the transition is silent, which is the whole problem: the work
   * finished and nothing on screen changed. A desktop notification covers the case
   * where the student has switched to something else, which is most of the time
   * while a free tier is taking twenty minutes.
   */
  useEffect(() => {
    if (!progress) return;
    if (progress.running) {
      wasRunning.current = true;
      announced.current = false;
      return;
    }
    if (!wasRunning.current || announced.current) return;
    announced.current = true;
    wasRunning.current = false;

    /**
     * Say what actually happened.
     *
     * This used to fall straight to "your classes and study plan are up to date"
     * whenever `problem` was null, which it is whenever *some* messages were read.
     * A run that understood 4 of 10 and failed 6 therefore announced that
     * everything was current — in the panel and in the OS notification — while six
     * messages, and whatever classes they contained, were still unread.
     */
    const unread = progress.failed + progress.rateLimited + progress.remaining;
    const summary = progress.problem
      ? `Stopped early: ${progress.problem}`
      : unread > 0
        ? `Read ${progress.ok} of ${progress.total} messages — ${unread} still to read${
            progress.rateLimited > 0 ? ' (the connection was rate limited)' : ''
          }. Press Understand again to carry on.`
        : `Read ${progress.ok} of ${progress.total} messages. Your classes and study plan are up to date.`;
    setNote(summary);
    onFinished?.();
    void notify('TheToDo — reading engine', summary);
  }, [progress, onFinished]);

  const stop = async () => {
    setStopping(true);
    setNote(null);
    try {
      const r = (await engine.stop()) as { ok: boolean; notes: string[] };
      setNote(r.notes.join(' '));
      await poll();
      onFinished?.();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setStopping(false);
    }
  };

  if (up === false) {
    /**
     * Three honest states, not one.
     *
     * "The reading engine is starting" was shown whether the engine was genuinely
     * booting, or the app had already tried and failed, or it was never even
     * attempted — all three looked identical, and it stayed on screen forever in the
     * last two cases. Someone watching it had no way to tell a slow start from a
     * failed one, which is the one thing this panel exists to say.
     */
    if (attempted && failedReason) {
      return (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.05] p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-rose-300 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-rose-100">
                The reading engine could not be started
              </p>
              <p className="text-[11.5px] text-rose-200/70 mt-1 leading-relaxed break-words">
                {failedReason}
              </p>
            </div>
          </div>
          <button
            onClick={retry}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-100
                       text-xs font-medium border border-rose-500/30 hover:bg-rose-500/25 transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Try again
          </button>
        </div>
      );
    }

    return (
      <div className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.05] px-3 py-2.5 text-[11.5px] text-amber-200/85">
        <Clock className="h-3.5 w-3.5 shrink-0 animate-pulse" />
        The reading engine is starting. This fills in as soon as it answers.
      </div>
    );
  }

  const running = progress?.running === true;
  const done = progress?.processed ?? 0;
  const total = progress?.total ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div
      className={cn(
        'rounded-xl border p-3.5 space-y-2.5',
        running
          ? 'border-cyan-500/30 bg-cyan-500/[0.05]'
          : 'border-white/10 bg-white/[0.02]'
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {running ? (
          <>
            <Activity className="h-3.5 w-3.5 text-cyan-400 shrink-0 animate-pulse" />
            <span className="text-[12.5px] text-cyan-100 font-medium tabular-nums">
              Understanding {done} of {total}
            </span>
            {progress?.remaining ? (
              <span className="text-[11px] text-slate-500 tabular-nums">
                {progress.remaining} still to read
              </span>
            ) : null}
            {progress?.perMinute ? (
              <span className="text-[11px] text-slate-500 tabular-nums">
                {progress.perMinute}/min
              </span>
            ) : null}
            <span className="text-[11px] text-slate-500">{eta(progress?.etaSeconds ?? 0)}</span>
            <span className="flex-1" />
            <button
              onClick={stop}
              disabled={stopping}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-200
                         text-[11px] font-medium border border-rose-500/30 hover:bg-rose-500/25
                         transition-colors disabled:opacity-50"
            >
              <Square className="h-3 w-3" />
              {stopping ? 'Stopping…' : 'Stop'}
            </button>
          </>
        ) : (
          <>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="text-[12.5px] text-slate-200 font-medium">
              {window_ ? `Idle — reading the last ${window_.days} day${window_.days === 1 ? '' : 's'}` : 'Idle'}
            </span>
            {window_ ? (
              <span className="text-[11px] text-slate-500 tabular-nums">
                {window_.pending === 0
                  ? 'everything in the window is understood'
                  : `${window_.pending} to read`}
                {window_.outOfWindow > 0 ? ` · ${window_.outOfWindow} older kept unread` : ''}
              </span>
            ) : null}
            {window_ && window_.pending > 0 ? (
              <span className="flex-1" />
            ) : null}
            {!compact && progress?.model ? (
              <span
                className="text-[10px] text-slate-600 font-mono truncate max-w-[22ch]"
                title={progress.connection ?? undefined}
              >
                {progress.model}
              </span>
            ) : null}
          </>
        )}
      </div>

      {running && total > 0 && (
        <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-[width] duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {running && progress?.lastMessage ? (
        <p className="text-[10.5px] text-slate-500 truncate">
          {progress.lastMessage}
          {progress.failed > 0 ? ` · ${progress.failed} failed` : ''}
        </p>
      ) : null}

      {note ? (
        <p className="text-[11px] px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.03] text-slate-300">
          {note}
        </p>
      ) : null}
    </div>
  );
}
