import { useCallback, useEffect, useRef, useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import {
  loadSchedule,
  toStudyPointer,
  type RadarBooster,
  type ScheduleExport,
} from './classRadar';
import { useBoosterStore, type StudyPointer } from '@/stores/boosterStore';
import { useSettingsStore } from '@/stores/settingsStore';

export interface ScheduleFeed {
  data: ScheduleExport | null;
  path: string;
  loading: boolean;
  error: string | null;
  lastChecked: number | null;
  /** Re-read the file, and re-publish the study-plan pointer. */
  refresh: () => Promise<void>;
}

/**
 * The schedule, read from the one export file the reading engine writes.
 *
 * This exists because the same load was written three times — in App, in the
 * Classes screen and in Settings — each with its own copy of the pointer sync.
 * Two copies of "load and publish" is how the booster banner and the classes list
 * end up disagreeing. One hook means one answer.
 *
 * Also pushes the newest study-plan post to the booster tracker, and out to the
 * Quick Capture overlay, because the boosters and the planner are two views of the
 * same reading and should never show different answers.
 *
 * `onRead` fires after every successful read with the data, so a screen that needs
 * to react — the Classes screen reconciling the task list, for instance — can do
 * so without loading the file a second time.
 */
/**
 * Everything a study pointer says, as one string.
 *
 * Comparing only the episode and the tute name meant a repost of the same episode —
 * new question numbers, a corrected headline — was indistinguishable from no change.
 */
function pointerKey(p: StudyPointer | null): string {
  if (!p) return '';
  return [p.kind, p.episode, p.tute, p.postedAt, p.questionCount, p.headline, (p.questions ?? []).join(',')]
    .map((v) => (v === null || v === undefined ? '' : String(v)))
    .join('|');
}

export function useScheduleFeed(onRead?: (data: ScheduleExport) => void): ScheduleFeed {
  const [data, setData] = useState<ScheduleExport | null>(null);
  const [path, setPath] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<number | null>(null);

  const applyPointer = useCallback((plan: RadarBooster[]) => {
    const next = toStudyPointer(plan);
    const before = useBoosterStore.getState().pointer;
    // Compared in full, not just by episode number. A teacher who reposts the same
    // episode with new questions or a corrected headline produced a pointer that
    // differed in everything except the two fields being compared, so nothing was
    // updated and the Boosters screen and the overlay kept the old headline.
    if (pointerKey(next) === pointerKey(before)) return;
    useBoosterStore.getState().setPointer(next);
    void emit('booster-pointer', next).catch(() => {
      /* the overlay window may not be open */
    });
  }, []);

  // Kept in a ref so a caller passing an inline function does not cause a new
  // read on every render, which would loop.
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  /**
   * Read the export.
   *
   * Everything after `setLoading(true)` runs inside try/finally now. A schedule
   * written by an older build, or edited by hand, can have `events` and no
   * `boosterPlan`; `applyPointer` then threw on `[...undefined]`, and the throw
   * landed between `setData` and `setLoading(false)` — so the spinner never
   * stopped, no error was shown, and the caller's `await` rejected into nothing.
   * The screen simply stopped updating, which looks like a dead app.
   */
  const read = useCallback(
    async (force: boolean) => {
      setLoading(true);
      try {
        const r = await loadSchedule(force);
        setPath(r.path);
        if (r.ok && r.data) {
          setData(r.data);
          setError(null);
          // An older file may not carry a study plan at all. That is a missing
          // feature, not a broken read.
          applyPointer(Array.isArray(r.data.boosterPlan) ? r.data.boosterPlan : []);
          onReadRef.current?.(r.data);
        } else {
          setData(null);
          setError(r.error);
        }
      } catch (err) {
        setError(`Could not read the schedule: ${(err as Error)?.message ?? String(err)}`);
      } finally {
        setLastChecked(Date.now());
        setLoading(false);
      }
    },
    [applyPointer]
  );

  const refresh = useCallback(() => read(true), [read]);

  useEffect(() => {
    void read(false);
  }, [read]);

  // Reading from Settings counts as checking, so the "last read" line is honest
  // whichever screen the student refreshed from.
  useEffect(() => {
    return useSettingsStore.subscribe((s, prev) => {
      if (s.classRadarCheckedAt !== prev.classRadarCheckedAt) setLastChecked(s.classRadarCheckedAt);
    });
  }, []);

  return { data, path, loading, error, lastChecked, refresh };
}
