import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { setEngineToday } from './today';

/**
 * Talking to the reading engine.
 *
 * The engine is a separate process on a loopback port, and every call goes
 * through a Rust command rather than a browser fetch. That keeps the port and the
 * data folder in one place, means the webview never needs a CORS exemption or
 * knows where anything is on disk, and gives a single honest answer to "is it
 * even running?".
 */

/** The one port both halves agree on. */
export const ENGINE_PORT = 5188;

/**
 * The reading window, as the student sees it.
 *
 * The distinction that matters: `inWindow` and `pending` are a job with an end to
 * it, `outOfWindow` is history that is kept but not read. Reporting all three is
 * what stops "1,344 messages" reading like a backlog that can never be finished.
 */
export interface ReadingWindow {
  /** How many days back is worth understanding. */
  days: number;
  /** Messages inside the window. */
  inWindow: number;
  /** Of those, how many still need reading. */
  pending: number;
  /** Kept but deliberately not read, so widening the window is instant. */
  outOfWindow: number;
  /** ISO dates, so the window has a visible edge. */
  from: string;
  to: string;
  /** Oldest message on file, which is usually much further back. */
  oldestKept: string | null;
  min?: number;
  max?: number;
}

export interface EngineState {
  ok?: boolean;
  mode?: string;
  authenticated?: boolean;
  account?: { username?: string; firstName?: string } | null;
  mtprotoConfigured?: boolean;
  sessionStored?: boolean;
  providerReady?: boolean;
  telegramConnected?: boolean;
  lastSyncAt?: number | null;
  pendingAnalysis?: number;
  advice?: { headline: string; detail?: string; action?: string } | null;
  aiStats?: { aiOk: number; aiFailed: number; lowConfidence: number };
  settings?: {
    provider: string;
    model: string;
    batchSize: number;
    autoSyncEnabled: boolean;
    autoSyncMinutes: number;
  };
  channels?: Array<{ id: number; username: string; title: string; subject: string; teacher: string; kind: string; accent: string; enabled: number; last_sync_at: number | null; last_scanned_id: number; member_count: number | null }>;
  readingWindow?: ReadingWindow;
  /**
   * The engine's own answer to "what day is it", in Colombo time.
   *
   * The app takes its idea of today from here rather than from the machine clock,
   * because the tuition calendar is in Colombo and the two must not disagree.
   */
  now?: { date: string; time: string; label: string };
  [k: string]: unknown;
}

/** How far a reading run has got, as the engine reports it. */
export interface AnalysisProgress {
  running: boolean;
  /** Messages to process in this run. */
  total: number;
  processed: number;
  /** Of those, how many were actually understood. */
  ok: number;
  failed: number;
  rateLimited: number;
  remaining: number;
  perMinute: number;
  etaSeconds: number;
  connection: string | null;
  model: string | null;
  /** Set when a run stopped early, with the reason in words. */
  problem: string | null;
  lastMessage: string | null;
  /** Messages fetched but not yet read. */
  waiting: number;
}

/** Per-channel reading coverage, from the engine's own SQL. */
export interface EngineChannelStats {
  id: number;
  messages: number;
  understood: number;
  rulesOnly: number;
  failed: number;
  oldest: number | null;
  newest: number | null;
  events: number;
  links: number;
}

export interface EngineConnection {
  id: string;
  name: string;
  kind: string;
  baseUrl?: string;
  model: string;
  active: boolean;
  requiresKey: boolean;
  removable: boolean;
  keys: Array<{
    id: string;
    label: string;
    masked: string;
    status: string;
    used: number;
    ok: number;
    coolingDown: boolean;
  }>;
  keySummary: { total: number; available: number; rateLimited: number; invalid: number };
  models: Array<{ id: string; free?: boolean; isFree?: boolean; why?: string }>;
  modelsWarning?: string;
}

/**
 * A failed engine call, said in words a student can act on.
 *
 * These errors are shown verbatim in Settings and on the classes screen, and the raw
 * text was whatever the bridge produced — 'failed to invoke engine_request' or, in the
 * harness, 'no stub for engine_request'. The detail is still logged for a bug report;
 * the sentence on screen says what happened and what to try.
 */
export class EngineError extends Error {
  detail?: string;
  constructor(message: string, detail?: string) {
    super(message);
    this.name = 'EngineError';
    this.detail = detail;
  }
}

async function call(path: string, method = 'GET', body?: unknown): Promise<any> {
  let text: string;
  try {
    text = await invoke<string>('engine_request', {
      path,
      method,
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    console.error('[engine] ' + method + ' ' + path + ' failed:', detail);
    throw new EngineError(
      'The reading engine did not answer. It starts with the app, so give it a moment and try again — if it stays quiet, check Settings › Tuition channels.',
      detail
    );
  }
  const parsed = text ? JSON.parse(text) : null;
  // Every state response carries the engine's date. Taking it here means the app's
  // idea of today follows the tuition calendar rather than the machine's timezone,
  // without each caller having to remember to look.
  const now = parsed?.now?.date;
  if (typeof now === 'string') setEngineToday(now);
  return parsed;
}

export const engine = {
  state: () => call('/api/state'),
  channels: () => call('/api/channels'),
  setChannel: (id: number, enabled: boolean) => call(`/api/channels/${id}`, 'PATCH', { enabled }),
  channelStats: () => call('/api/channel-stats') as Promise<Record<number, EngineChannelStats>>,
  /** Fetch new messages. `only` is a channel username, e.g. "RD27T". */
  sync: (only?: string) => call('/api/sync', 'POST', only ? { only } : {}),
  /** Read new messages and understand them in one go, when you want to wait. */
  syncAndUnderstand: (only?: string) => call('/api/sync', 'POST', only ? { only, analyze: true } : { analyze: true }),
  analyze: () => call('/api/analyze', 'POST', {}),
  analysis: () => call('/api/analysis') as Promise<AnalysisProgress>,
  cancelAnalyze: () => call('/api/analyze/cancel', 'POST', {}),

  /**
   * Stop everything, whatever is in flight.
   *
   * One call rather than two, because "make it stop" is not a question worth
   * asking anyone which of a fetch or an understanding they meant. Stopping never
   * discards work already done, and says what it caught.
   */
  stop: () => call('/api/stop', 'POST', {}) as Promise<{ ok: boolean; notes: string[] }>,

  /** Re-read the open groups so announcements can be told from chatter, then clear the chatter. */
  refreshGroups: () =>
    call('/api/groups/refresh', 'POST', {}) as Promise<{
      removed: number;
      alreadyFlagged: number;
      notes: string[];
      classes: number;
    }>,
  dashboard: () => call('/api/dashboard'),
  events: () => call('/api/events'),
  messages: (limit = 60) => call(`/api/messages?limit=${limit}`),
  tasks: () => call('/api/tasks'),
  links: () => call('/api/links'),
  boosterPlan: () => call('/api/booster-plan'),

  /** Re-read the channels and write schedule.json, which is what the app reads. */
  export: (days = 21) => call(`/api/export?days=${days}&save=1`),

  connections: () => call('/api/connections') as Promise<EngineConnection[]>,
  addConnection: (name: string, baseUrl: string, apiKey: string) =>
    call('/api/connections', 'POST', { name, baseUrl, apiKey }),
  use: (id: string) => call('/api/connections/activate', 'POST', { id }),
  setModel: (id: string, model: string) => call(`/api/connections/${id}`, 'PATCH', { model }),
  tryConnection: (id: string) => call(`/api/connections/${id}/try`, 'POST', {}),
  refreshModels: (id: string) => call(`/api/connections/${id}/refresh-models`, 'POST', {}),
  removeConnection: (id: string) => call(`/api/connections/${id}`, 'DELETE'),

  keys: () => call('/api/keys'),
  addKey: (provider: string, key: string, label: string) =>
    call('/api/keys', 'POST', { provider, key, label }),
  /** The engine edits a key rather than removing it, so a bad one can be revived. */
  editKey: (id: string, patch: Record<string, unknown>) => call(`/api/keys/${id}`, 'PATCH', patch),
  removeKey: (id: string) => call(`/api/keys/${id}`, 'DELETE'),
  testKeys: () => call('/api/keys/test', 'POST', {}),
  revive: (provider: string) => call('/api/keys/revive', 'POST', { provider }),

  crosscheck: () => call('/api/crosscheck'),
  setCrosscheck: (patch: Record<string, unknown>) => call('/api/crosscheck', 'PATCH', patch),
  runCrosscheck: () => call('/api/crosscheck/run', 'POST', {}),

  settings: () => call('/api/settings'),
  saveSettings: (patch: Record<string, unknown>) => call('/api/settings', 'PATCH', patch),

  models: (provider: string) => call(`/api/models?provider=${encodeURIComponent(provider)}`),

  /**
   * How much history is worth understanding.
   *
   * A free tier cannot read a year of channel history, so the engine only
   * *understands* a recent window. The raw messages are always kept — this decides
   * what gets read, not what exists.
   */
  readingWindow: () => call('/api/reading-window') as Promise<ReadingWindow>,
  setReadingWindow: (days: number) =>
    call('/api/reading-window', 'PATCH', { days }) as Promise<ReadingWindow & { note: string }>,

  telegramMe: () => call('/api/telegram/me'),

  login: { start: () => call('/api/telegram/login/start', 'POST', {}) },
  loginCode: (phone: string, code: string) => call('/api/telegram/login/code', 'POST', { phone, code }),
  loginPassword: (password: string) => call('/api/telegram/login/password', 'POST', { password }),
  loginState: () => call('/api/telegram/login/state'),
  logout: () => call('/api/telegram/logout', 'POST', {}),
};

/** Is anything listening for the engine? Never throws — "no" is a normal answer. */
export async function engineAlive(): Promise<boolean> {
  try {
    return await invoke<boolean>('engine_alive');
  } catch {
    return false;
  }
}

/**
 * Telegram API credentials, masked, read from the one file in the one data folder.
 *
 * Goes through Rust rather than the engine's API on purpose: it has to work while
 * the engine is stopped, which is exactly when you need to see whether
 * credentials are already set.
 */
export async function telegramCredentials(): Promise<string> {
  return invoke<string>('engine_credentials');
}

/** Write them to the same file. Both blanks clears them. */
export async function saveTelegramCredentials(apiId: string, apiHash: string): Promise<string> {
  return invoke<string>('engine_credentials_save', { apiId, apiHash });
}

/** The one data folder: messages, database, Telegram session, schedule export. */
export async function engineDataDir(): Promise<string> {
  return invoke<string>('engine_data_dir');
}

/** The schedule export, derived from the data folder rather than guessed at. */
export async function engineSchedulePath(): Promise<string> {
  return invoke<string>('engine_schedule_path');
}

/** The runnable engine bundle, resolved in Rust so the webview never hard-codes it. */
export async function engineBundlePath(): Promise<string> {
  return invoke<string>('engine_bundle_path');
}

/** The last thing the engine printed — used to explain a failed start. */
export async function engineLogTail(): Promise<string> {
  try {
    return await invoke<string>('engine_log_tail');
  } catch {
    return '';
  }
}

/** Where the overlay window sends captured items. */
export async function focusEmit(payload: unknown): Promise<void> {
  try {
    const win = getCurrentWebview();
    await win.emit('quick-capture', payload);
  } catch {
    /* outside Tauri (a plain browser probe), or the window is gone */
  }
}

/**
 * Start the engine and wait until it actually answers.
 *
 * Spawning is not the same as starting: the previous version returned a pid and
 * then reported failure, because the process it launched was the engine's
 * *library* entry point, which defines an app and exits without binding a port.
 * So this polls the health endpoint and, if the child dies on the way up,
 * returns what it printed rather than a guess about the data folder.
 */
export async function launchEngine(
  bundlePath: string,
  dataDir: string,
  port: number = ENGINE_PORT
): Promise<{ pid: number }> {
  const started = await invoke<number>('engine_launch', {
    enginePath: bundlePath,
    port,
    dataDir,
  });

  // Boot involves opening the database and warming provider catalogues, so give
  // it a real window rather than a fixed number of sleeps.
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (await engineAlive()) return { pid: started };
    await new Promise((r) => setTimeout(r, 500));
  }

  const log = (await engineLogTail()).trim();
  const detail = log
    ? `The last thing it printed was:\n${log.split('\n').slice(-6).join('\n')}`
    : 'It exited without printing anything. THETODO_DEBUG=1 makes it talk.';
  throw new Error(`The engine process started but never answered on port ${port}. ${detail}`);
}
