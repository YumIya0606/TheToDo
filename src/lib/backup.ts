export interface BackupData {
  version: string;
  exportedAt: string;
  tasks: unknown;
  notes: unknown;
  diary: unknown;
  automation: unknown;
  settings: unknown;
  /** The study planner: commitments, reminders, subjects. */
  planner: unknown;
  /** Every booster episode and the watch progress on it. */
  boosters: unknown;
  /** Study-time analytics from Focus Mode. */
  focus: unknown;
  /** Tags the student defined, with their colours. */
  tags: unknown;
  /**
   * The reading engine's own configuration and channel list.
   *
   * The messages themselves are deliberately *not* copied into a JSON backup: they
   * are re-readable from Telegram, and embedding a database in a download would
   * make the file enormous and useless on its own. What is worth carrying is the
   * configuration — which channels, which provider, which reading window — so a
   * restore on a new machine does not start from nothing.
   *
   * The message history is a folder, and the folder now lives inside the project,
   * so copying the project copies it too.
   */
  engine: {
    dataDir: string | null;
    settings?: unknown;
    channels?: unknown;
  };
}

export type SaveMethod = 'tauri' | 'browser' | 'cancelled' | 'failed';

const safeParse = (raw: string | null, fallback: unknown) => {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

/** Read a section out of a backup without asserting its exact shape. */
function section(data: Partial<BackupData>, field: string): unknown {
  return (data as unknown as Record<string, unknown>)[field];
}

/**
 * Every persisted key, so a new store cannot be added without appearing in a
 * backup. These were previously missing, which meant exporting and re-importing
 * silently lost the whole planner, all 460 booster episodes, every hour of study
 * analytics and every tag the student had defined.
 */
const STORAGE_KEYS = {
  tasks: 'thetodo-task-storage',
  notes: 'thetodo-notes',
  diary: 'thetodo-diary-storage',
  automation: 'thetodo-automation-jobs',
  settings: 'thetodo-settings',
  planner: 'thetodo-planner-storage',
  boosters: 'thetodo-boosters-v2',
  focus: 'thetodo-focus-storage',
  tags: 'thetodo-tag-storage',
} as const;

/**
 * Aggregate all persisted Zustand/localStorage data into one backup object.
 */
export async function collectBackupData(): Promise<BackupData> {
  const out = {
    version: '1.2',
    exportedAt: new Date().toISOString(),
  } as BackupData;
  for (const [field, key] of Object.entries(STORAGE_KEYS)) {
    // A key that has never been written stays absent rather than becoming null,
    // so a restore does not overwrite it with an empty store.
    (out as unknown as Record<string, unknown>)[field] = safeParse(
      localStorage.getItem(key),
      undefined
    );
  }

  /**
   * Note where the reading engine keeps its messages, and carry its configuration
   * across with them.
   *
   * The folder is inside the project now, so a copy of the project already contains
   * the history; what a JSON backup uniquely needs is the setup, because that lives
   * in the engine's database and nowhere else.
   */
  try {
    const { engineDataDir, engine, engineAlive } = await import('./engine');
    out.engine = { dataDir: await engineDataDir() };
    if (await engineAlive()) {
      const [settings, channels] = await Promise.all([
        engine.settings().catch(() => undefined),
        engine.channels().catch(() => undefined),
      ]);
      out.engine.settings = settings;
      out.engine.channels = channels;
    }
  } catch {
    out.engine = { dataDir: null };
  }

  return out;
}

/**
 * Restore a backup: writes each section back into the exact localStorage keys
 * the persisted Zustand stores rehydrate from, then the app reloads.
 *
 * Accepts both the current export format (full persist envelopes like
 * `{ state: { tasks: [...] }, version: 0 }`) and legacy bare arrays/objects.
 *
 * Returns the list of storage keys actually restored.
 */
export interface RestoreResult {
  /** Stores that were written. */
  restored: string[];
  /** Stores the backup carried but this browser refused to store. */
  skipped: string[];
}

export function restoreBackupData(data: Partial<BackupData>): RestoreResult {
  // stateField is the name inside the store's `state`. Empty means the whole
  // state object is the payload.
  const keys: { field: keyof BackupData; storageKey: string; stateField: string }[] = [
    { field: 'tasks', storageKey: STORAGE_KEYS.tasks, stateField: 'tasks' },
    { field: 'notes', storageKey: STORAGE_KEYS.notes, stateField: 'notes' },
    { field: 'diary', storageKey: STORAGE_KEYS.diary, stateField: 'entries' },
    { field: 'automation', storageKey: STORAGE_KEYS.automation, stateField: 'jobs' },
    { field: 'settings', storageKey: STORAGE_KEYS.settings, stateField: '' },
    { field: 'planner', storageKey: STORAGE_KEYS.planner, stateField: '' },
    { field: 'boosters', storageKey: STORAGE_KEYS.boosters, stateField: '' },
    { field: 'focus', storageKey: STORAGE_KEYS.focus, stateField: '' },
    { field: 'tags', storageKey: STORAGE_KEYS.tags, stateField: '' },
  ];

  const restored: string[] = [];
  const skipped: string[] = [];
  for (const { field, storageKey, stateField } of keys) {
    const value = section(data, field);
    if (value === undefined || value === null) continue;

    // Already a persist envelope ({ state, version }) — write it back verbatim.
    const isEnvelope =
      typeof value === 'object' && !Array.isArray(value) && 'state' in (value as Record<string, unknown>);

    const payload = isEnvelope
      ? value
      : { state: stateField ? { [stateField]: value } : value, version: 0 };

    try {
      localStorage.setItem(storageKey, JSON.stringify(payload));
      restored.push(storageKey);
    } catch {
      // Storage full or blocked. Named rather than swallowed: the student is told
      // how many sections were restored, and a count that quietly omits one is a
      // wrong answer to a question about their data.
      skipped.push(storageKey);
    }
  }

  return { restored, skipped };
}

/**
 * Push the reading engine's configuration back after a restore.
 *
 * Best-effort and separate from the storage writes, because it needs the engine to
 * be running and the webview to reach it — neither of which is true during a
 * restore on a fresh machine. The messages are re-readable either way, so failing
 * here is a smaller loss than failing the whole restore, but it is reported rather
 * than swallowed.
 */
export async function restoreEngineConfig(data: Partial<BackupData>): Promise<string> {
  const engine = (data.engine ?? {}) as BackupData['engine'];
  if (!engine?.settings && !engine?.channels) return '';

  try {
    const { engine: api, engineAlive } = await import('./engine');
    if (!(await engineAlive())) {
      return 'Start the reading engine and restore again to bring its settings back.';
    }
    if (engine.settings) {
      const s = engine.settings as Record<string, unknown>;
      await api.saveSettings({
        provider: s.provider,
        model: s.model,
        batchSize: s.batchSize,
        autoSyncEnabled: s.autoSyncEnabled,
        autoSyncMinutes: s.autoSyncMinutes,
        useLayaTriage: s.useLayaTriage,
        layaEndpoint: s.layaEndpoint,
      });
    }
    if (Array.isArray(engine.channels)) {
      const current = (await api.channels()) as Array<{ id: number; enabled: number }>;
      const wanted = new Map(
        (engine.channels as Array<{ id: number; enabled: number }>).map((c) => [c.id, c.enabled])
      );
      for (const c of current) {
        if (!wanted.has(c.id) || wanted.get(c.id) === c.enabled) continue;
        await api.setChannel(c.id, wanted.get(c.id) === 1);
      }
    }
    return 'Channels, provider and reading window restored.';
  } catch (e) {
    return `Could not restore the engine settings: ${(e as Error).message}`;
  }
}

function browserDownload(jsonString: string) {
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `thetodo-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Save backup to disk.
 *
 * Strategy:
 *  1. Try the native Tauri save-dialog + fs write via @tauri-apps/plugin-dialog
 *     and @tauri-apps/plugin-fs (strict async/await, no promise chaining).
 *  2. If the dialog is cancelled, report 'cancelled' silently.
 *  3. On ANY other failure (browser dev mode, missing permissions, plugin
 *     unavailable) fall back to a web Blob download inside the catch block —
 *     never re-throws, so no unhandled-rejection / "reading 'catch'" errors.
 */
export async function saveBackupToDisk(jsonString: string): Promise<SaveMethod> {
  try {
    const dialog = await import('@tauri-apps/plugin-dialog');
    const fs = await import('@tauri-apps/plugin-fs');

    const filePath = await dialog.save({
      title: 'Save Backup Location',
      defaultPath: `thetodo-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (!filePath) {
      // User pressed Cancel in the native dialog — not an error.
      return 'cancelled';
    }

    await fs.writeTextFile(filePath, jsonString);

    try {
      localStorage.setItem('thetodo-backup-path', filePath);
    } catch {
      /* non-fatal */
    }

    return 'tauri';
  } catch (error) {
    console.warn('Native save unavailable, falling back to browser download:', error);
    try {
      browserDownload(jsonString);
    } catch (downloadError) {
      // Both routes failed — a full disk, a permission, a browser that blocks the
      // download. Reporting 'browser' here told the student their backup was in the
      // downloads folder when nothing had been written anywhere.
      console.error('Browser fallback download failed:', downloadError);
      return 'failed';
    }
    return 'browser';
  }
}

/**
 * Export everything, and say plainly where it went.
 *
 * The caller wants a sentence for the screen, not a boolean, because "saved" and
 * "downloaded to your browser" are different outcomes and the student needs to
 * know which happened to put the file somewhere they can find.
 */
export async function exportBackup(): Promise<string> {
  const data = await collectBackupData();
  const json = JSON.stringify(data, null, 2);
  const method = await saveBackupToDisk(json);

  if (method === 'cancelled') return 'Export cancelled.';
  if (method === 'tauri') {
    const counts = countItems(data);
    return `Backup saved${counts ? ` · ${counts}` : ''}.`;
  }
  if (method === 'failed') {
    return 'The backup was not saved: the file could not be written and the download was blocked. Nothing has been lost — try again, or choose a different folder.';
  }
  return 'Native save was unavailable, so the backup went to your browser downloads.';
}

/** A short "so many of what" line, so a backup says what it actually contains. */
function countItems(data: BackupData): string {
  const listIn = (envelope: unknown, field: string): number => {
    if (Array.isArray(envelope)) return envelope.length;
    if (envelope && typeof envelope === 'object') {
      const state = (envelope as { state?: Record<string, unknown> }).state;
      if (state && Array.isArray(state[field])) return (state[field] as unknown[]).length;
    }
    return 0;
  };
  const tasks = listIn(data.tasks, 'tasks');
  const notes = listIn(data.notes, 'notes');
  const diary = listIn(data.diary, 'entries');
  return [
    tasks ? `${tasks} task${tasks === 1 ? '' : 's'}` : null,
    notes ? `${notes} note${notes === 1 ? '' : 's'}` : null,
    diary ? `${diary} diary entr${diary === 1 ? 'y' : 'ies'}` : null,
    'planner, boosters and study history',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Pick a backup file and put it back.
 *
 * Returns what was restored, so the caller can report it honestly — including the
 * case where the app's data came back but the engine's settings did not, because the
 * engine was not running. Returns null when the student cancels, so the caller can
 * stay quiet rather than reporting a failure they caused on purpose.
 */
export async function pickAndRestore(): Promise<{
  stores: number;
  /** Sections the backup carried that this browser refused to store. */
  skipped: number;
  engineNote: string;
} | null> {
  const dialog = await import('@tauri-apps/plugin-dialog');
  const fs = await import('@tauri-apps/plugin-fs');

  const filePath = await dialog.open({
    title: 'Choose a backup',
    multiple: false,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (!filePath) return null;

  const text = await fs.readTextFile(filePath);
  let parsed: Partial<BackupData>;
  try {
    parsed = JSON.parse(text) as Partial<BackupData>;
  } catch {
    throw new Error('That file is not a TheToDo backup — it is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || !('version' in parsed)) {
    throw new Error('That JSON file is not a TheToDo backup: it has no version marker.');
  }

  const { restored, skipped } = restoreBackupData(parsed);
  if (restored.length === 0) {
    throw new Error(
      skipped.length
        ? 'This browser refused to store any of that backup. Nothing was changed.'
        : 'That backup contained nothing this app recognises.'
    );
  }
  // The engine's settings live in its own database, so they are restored after the
  // reload is scheduled but before the page actually goes — the page is still here.
  const engineNote = await restoreEngineConfig(parsed);

  // Reload so every store rehydrates from what was just written.
  setTimeout(() => window.location.reload(), 400);
  return { stores: restored.length, skipped: skipped.length, engineNote };
}
