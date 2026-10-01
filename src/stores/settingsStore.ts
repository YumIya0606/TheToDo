import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ListDensity = 'comfortable' | 'compact';

interface SettingsState {
  /** Write a backup every time the app closes. */
  isAutoBackupEnabled: boolean;
  autoBackupPath: string | null;

  /**
   * Where the reading engine's schedule export is read from.
   *
   * Normally null, meaning "the one data folder the engine uses" — which is
   * resolved in Rust so the app and the engine cannot disagree. Only set when
   * deliberately pointing at a different file, and reset to null otherwise.
   */
  classRadarPath: string | null;
  /** When the Classes screen last read that file successfully. */
  classRadarCheckedAt: number | null;

  /** Appearance, kept here rather than in the UI store so it is backed up. */
  themeEnabled: boolean;
  listDensity: ListDensity;

  /** How many things the app is holding, for the About and backup screens. */
  trackedCount: number;

  toggleAutoBackup: () => void;
  setAutoBackup: (on: boolean) => void;
  setAutoBackupPath: (path: string | null) => void;

  setClassRadarPath: (path: string | null) => void;
  markClassRadarChecked: () => void;

  setThemeEnabled: (on: boolean) => void;
  setDensity: (d: ListDensity) => void;
  setTrackedCount: (n: number) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      isAutoBackupEnabled: false,
      autoBackupPath: null,
      classRadarPath: null,
      classRadarCheckedAt: null,
      themeEnabled: true,
      listDensity: 'comfortable',
      trackedCount: 0,

      toggleAutoBackup: () => set((state) => ({ isAutoBackupEnabled: !state.isAutoBackupEnabled })),
      setAutoBackup: (on) => set({ isAutoBackupEnabled: on }),
      setAutoBackupPath: (path) => set({ autoBackupPath: path }),

      setClassRadarPath: (path) => set({ classRadarPath: path }),
      markClassRadarChecked: () => set({ classRadarCheckedAt: Date.now() }),

      setThemeEnabled: (on) => set({ themeEnabled: on }),
      setDensity: (d) => set({ listDensity: d }),
      setTrackedCount: (n) => set({ trackedCount: n }),
    }),
    {
      name: 'thetodo-settings',
      // `trackedCount` is derived from the data and recomputed on launch, so it
      // is not worth persisting a number that can go stale.
      partialize: (s) => ({
        isAutoBackupEnabled: s.isAutoBackupEnabled,
        autoBackupPath: s.autoBackupPath,
        classRadarPath: s.classRadarPath,
        classRadarCheckedAt: s.classRadarCheckedAt,
        themeEnabled: s.themeEnabled,
        listDensity: s.listDensity,
      }),
    }
  )
);
