import { useEffect, useRef } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { collectBackupData, type BackupData } from '@/lib/backup';

/**
 * Keep an automatic copy of everything, in a file of its own.
 *
 * Two things were wrong with the version this replaces, and both destroyed data
 * rather than merely misbehaving:
 *
 * 1. It wrote to `localStorage['thetodo-backup-path']` — the file the student had
 *    chosen for their last *manual* export — and it wrote a hand-rolled four-field
 *    object (`tasks`, `notes`, `diaryEntries`, `exportDate`). So closing the app
 *    overwrote a complete backup with a partial one that the restore path then
 *    refused, because it had no `version` marker. The safety net the app advertises
 *    was gone the first time the app was closed after an export.
 *
 * 2. It ran from `beforeunload`, which cannot await an IPC write: the webview is
 *    torn down while the write is still in flight, so it usually never landed.
 *
 * It also ignored the Settings switch entirely, so the toggle was a dead control.
 * So: write on a short debounce after a change, into its own file, only when the
 * setting is on, and say so when it fails instead of logging to a console nobody
 * opens.
 */

/** The stores that make up a backup, as persisted keys. Polled cheaply. */
const WATCHED = [
  'thetodo-task-storage',
  'thetodo-notes',
  'thetodo-diary-storage',
  'thetodo-planner-storage',
  'thetodo-boosters-v2',
  'thetodo-focus-storage',
  'thetodo-tag-storage',
  'thetodo-automation-jobs',
  'thetodo-settings',
];

export function AutoBackup() {
  const enabled = useSettingsStore((s) => s.isAutoBackupEnabled);
  const path = useSettingsStore((s) => s.autoBackupPath);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signatureRef = useRef<string>('');
  const warnedRef = useRef(false);

  useEffect(() => {
    if (!enabled || !path) return;

    let cancelled = false;

    const save = async () => {
      try {
        const data: BackupData = await collectBackupData();
        // Nothing changed since the last write: do not touch the file.
        const signature = JSON.stringify(data);
        if (signature === signatureRef.current) return;
        const fs = await import('@tauri-apps/plugin-fs');
        await fs.writeTextFile(path, JSON.stringify(data, null, 2));
        signatureRef.current = signature;
        warnedRef.current = false;
      } catch (error) {
        if (cancelled) return;
        // Once per session, in the window the student is looking at.
        if (!warnedRef.current) {
          warnedRef.current = true;
          const { showInAppToast } = await import('@/components/common/InAppToast');
          showInAppToast(
            `Automatic backup could not be written: ${(error as Error)?.message ?? 'unknown error'}`
          );
        }
      }
    };

    /**
     * A change is detected by comparing the serialised stores, debounced so a
     * burst of edits costs one write. Polling is used rather than subscribing to
     * nine stores because each of them is a separate zustand instance whose
     * `subscribe` would need its own wiring, and this app's data is small enough
     * that a comparison every twenty seconds is free.
     */
    const check = () => {
      const digest = WATCHED.map((k) => localStorage.getItem(k) ?? '').join('\u0000');
      if (digest === signatureRef.current) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void save();
      }, 2000);
      // Remembered immediately so an unchanged poll does not re-arm the timer.
      signatureRef.current = digest;
    };

    check();
    const poll = setInterval(check, 20000);
    // A final attempt when the window is hidden; not `beforeunload`, which cannot
    // await, but close enough that almost nothing is lost.
    const onHide = () => {
      if (document.visibilityState === 'hidden') void save();
    };
    document.addEventListener('visibilitychange', onHide);

    return () => {
      cancelled = true;
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onHide);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [enabled, path]);

  return null;
}
