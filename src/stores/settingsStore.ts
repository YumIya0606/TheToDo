import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ListDensity = 'comfortable' | 'compact';

/**
 * How far the interface scale can go, and why those bounds.
 *
 * The floor is where the densest screens — the booster grid, the planner timeline —
 * start losing whole columns, and the ceiling is where a two-column card no longer
 * fits its container. Inside this range the layout holds, because everything scales
 * together rather than the text alone.
 */
export const UI_SCALE_MIN = 0.8;
export const UI_SCALE_MAX = 1.5;

function clampScale(n: number): number {
  if (!Number.isFinite(n)) return 1;
  // Rounded to 5% steps so the slider has something to snap to and the value is
  // something you can say out loud.
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Math.round(n * 20) / 20));
}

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

  /**
   * How large the whole interface is drawn, as a multiple.
   *
   * Applied as `zoom` on the document element rather than by changing a font size,
   * because the interface is written in explicit pixel sizes — `text-[11px]`,
   * `gap-2`, `p-4` — and there are hundreds of them. Scaling only the font would
   * make the text overflow boxes that did not grow with it, and the layout would
   * break exactly where the student needed it not to.
   *
   * `zoom` scales text and every measurement together, so the proportions hold: a
   * card that is twice as wide is also twice as tall, nothing overlaps, and nothing
   * needs a second thought at 130%. It costs some horizontal room, which is the
   * honest trade for actually being able to read the thing.
   */
  uiScale: number;

  /** How many things the app is holding, for the About and backup screens. */
  trackedCount: number;

  toggleAutoBackup: () => void;
  setAutoBackup: (on: boolean) => void;
  setAutoBackupPath: (path: string | null) => void;

  setClassRadarPath: (path: string | null) => void;
  markClassRadarChecked: () => void;

  setThemeEnabled: (on: boolean) => void;
  setUiScale: (scale: number) => void;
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
      uiScale: 1,
      trackedCount: 0,

      toggleAutoBackup: () => set((state) => ({ isAutoBackupEnabled: !state.isAutoBackupEnabled })),
      setAutoBackup: (on) => set({ isAutoBackupEnabled: on }),
      setAutoBackupPath: (path) => set({ autoBackupPath: path }),

      setClassRadarPath: (path) => set({ classRadarPath: path }),
      markClassRadarChecked: () => set({ classRadarCheckedAt: Date.now() }),

      setThemeEnabled: (on) => set({ themeEnabled: on }),
      setUiScale: (scale) => set({ uiScale: clampScale(scale) }),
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
        uiScale: s.uiScale,
      }),
    }
  )
);
