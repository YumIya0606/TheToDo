import path from "node:path";
import fs from "node:fs";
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
 * It lives inside the project, in a `data` folder beside the code: the engine is
 * part of this repository, so the project and everything it has read belong
 * together, and a wiped machine should not take the message history with it.
 *
 * The desktop app passes `CLASSRADAR_DATA_DIR`. The fallback has to resolve to the
 * same place rather than guessing, because a second location for the database is
 * how you end up with one live copy and one dead one and nothing on screen to say
 * which is which. So it walks up from this file looking for the project root —
 * the same test the Rust side uses, and `tools/check-sync.mjs` compares them.
 */
function projectRoot(): string {
  // From source: <project>/engine/server/src/paths.ts -> <project>
  // Bundled:     <project>/engine/dist/server.cjs      -> <project>
  let dir = APP_ROOT;
  for (let i = 0; i < 6; i++) {
    if (
      fs.existsSync(path.join(dir, "package.json")) &&
      fs.existsSync(path.join(dir, "engine"))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return APP_ROOT;
}

function defaultDataDir(): string {
  const envDir = process.env.CLASSRADAR_DATA_DIR;
  if (envDir) return path.resolve(envDir);
  // A `data` folder inside the project, if there is one already — that is where
  // the app puts it, and it is the only location that is ever used.
  const inProject = path.join(projectRoot(), "data");
  if (fs.existsSync(inProject)) return inProject;
  return path.join(projectRoot(), "data");
}

export const DATA_DIR: string = path.resolve(defaultDataDir());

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
