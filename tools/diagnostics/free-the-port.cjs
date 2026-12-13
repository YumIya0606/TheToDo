const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Free anything left over from a previous run.
 *
 * A dev build that is still running holds its own binary open, so `cargo` cannot
 * replace it and the next `tauri dev` dies on:
 *
 *   error: failed to remove file ...\target\debug\thetodo.exe
 *   Caused by: Access is denied. (os error 5)
 *
 * That message points at a permissions problem and reads like one, when the actual
 * cause is simply that the app is still open in another window. It also happens
 * easily without noticing, because closing a terminal does not stop a Tauri app
 * that was started from one, and the engine it started goes on running too.
 *
 * So this kills the app and the reading engine, and reports what it actually found
 * rather than failing quietly.
 */

const root = path.resolve(__dirname, '..', '..');

/** Run a command and return its output, tolerating a non-zero exit. */
function tryRun(command) {
  try {
    return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

const listApps = tryRun(
  `powershell -NoProfile -Command "Get-Process thetodo -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id"`
)
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean);

const appIds = listApps;
if (appIds.length) {
  tryRun(`taskkill /F /IM thetodo.exe /T`);
  console.log(`  stopped the app (pid ${appIds.join(', ')})`);
}

/**
 * The engine is a plain Node process, so it is found by what it is running rather
 * than by name — a `node` process that is only the engine is worth stopping, and
 * killing every node process would take the dev server and the test runner with it.
 */
const engineIds = tryRun(
  `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='node.exe'\\" | Where-Object { $_.CommandLine -match 'server-launcher[.]cjs|engine[/\\\\\\\\]dist' } | Select-Object -ExpandProperty ProcessId"`
)
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean);

for (const id of engineIds) {
  tryRun(`taskkill /F /PID ${id} /T`);
}
if (engineIds.length) {
  console.log(`  stopped the reading engine (pid ${engineIds.join(', ')})`);
}

if (!appIds.length && !engineIds.length) {
  console.log('Nothing was running. The port and the binary are free.');
} else {
  console.log('\nNow `npm run tauri dev` will rebuild cleanly.');
}
