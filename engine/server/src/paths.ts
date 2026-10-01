import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Where this module lives, in both module systems the engine runs under.
 *
 * `engine/server/src` is executed as ESM through tsx during development but is
 * bundled into a single CommonJS file for the desktop app, where `import.meta`
 * does not exist and `__dirname` does. Probing for both keeps one codebase
 * working in both places.
 */
export function moduleDir(): string {
  const metaUrl = (import.meta as unknown as { url?: string })?.url;
  if (typeof metaUrl === "string" && metaUrl.startsWith("file:")) {
    return path.dirname(fileURLToPath(metaUrl));
  }
  // Published by the CommonJS bundle's banner, which is the only place the
  // module-scoped __dirname is actually in scope.
  const bundled = (globalThis as unknown as { __engineDir?: string }).__engineDir;
  if (typeof bundled === "string" && bundled.length > 0) return bundled;
  return process.cwd();
}

/**
 * Root of the engine, in both layouts:
 *   from source   <project>/engine/server/src/paths.ts -> <project>/engine
 *   bundled       <project>/engine/dist/server.cjs    -> <project>/engine
 */
export const APP_ROOT: string = process.env.CLASSRADAR_APP_ROOT
  ? path.resolve(process.env.CLASSRADAR_APP_ROOT)
  : path.resolve(moduleDir(), "..");

/**
 * The one data folder, whether the engine is started by the desktop app or by
 * hand.
 *
 * The desktop app passes `CLASSRADAR_DATA_DIR`, but the fallback has to resolve
 * to the same place rather than to a folder inside the project. Falling back to
 * `<engine>/data` is what previously created a second database and a second
 * Telegram session — one live, one dead, and nothing on screen to say which was
 * which. The literal `ClassRadar/data` below is the same string the desktop shell
 * uses, and `tools/check-sync.mjs` compares them.
 */
function defaultDataDir(): string {
  const appData =
    process.env.APPDATA || // Windows
    (process.platform === "darwin"
      ? path.join(process.env.HOME ?? "", "Library", "Application Support")
      : process.env.XDG_DATA_HOME || path.join(process.env.HOME ?? "", ".local", "share"));

  if (!appData) {
    // Deliberately fatal rather than a guess. A second location for the database
    // is far worse than not starting: the student would not know which copy was
    // live, and could write to the wrong one.
    throw new Error(
      "Cannot find a home directory, so there is nowhere safe to keep the data folder. " +
        'Set CLASSRADAR_DATA_DIR to a folder you choose, or set APPDATA.'
    );
  }
  return path.join(appData, "ClassRadar", "data");
}

export const DATA_DIR: string = process.env.CLASSRADAR_DATA_DIR
  ? path.resolve(process.env.CLASSRADAR_DATA_DIR)
  : defaultDataDir();

/** Folder the desktop app reads the exported schedule from. */
export const SCHEDULE_FILE: string = path.join(DATA_DIR, "schedule.json");

/**
 * Telegram API credentials written by the app's Settings screen.
 *
 * The same name on both sides, in the one data folder, so choosing credentials
 * in the app is genuinely enough — no second file, and no .env edit.
 */
export const CREDENTIALS_FILE: string = path.join(DATA_DIR, "telegram-credentials.json");

/**
 * Keep the engine quiet.
 *
 * The MTProto client writes an INFO banner on every connect. Launched as a
 * background process by the desktop app, that is noise in a log nobody is
 * watching, and it is easy to mistake for something going wrong. Suppressed
 * unless something is genuinely wrong, and restorable with THETODO_DEBUG=1 when
 * a connection problem needs tracing.
 */
export function quietenEngine(): void {
  if (process.env.THETODO_DEBUG === "1") return;
  const realWarn = console.warn.bind(console);
  const realError = console.error.bind(console);
  const isLibraryNoise = (args: unknown[]) =>
    typeof args[0] === "string" &&
    /^\[INFO\]/.test(args[0]) &&
    args.some((a) => typeof a === "string" && /teleproto|LAYER|version/.test(a));
  console.warn = (...args: unknown[]) => {
    if (isLibraryNoise(args)) return;
    realWarn(...args);
  };
  console.error = (...args: unknown[]) => {
    if (isLibraryNoise(args)) return;
    realError(...args);
  };
}
