#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use std::process::Command;
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_global_shortcut::{Builder as ShortcutBuilder, Code, Modifiers, Shortcut, ShortcutState};

/// What actually happened when a script ran.
#[derive(serde::Serialize)]
struct ScriptRun {
    ok: bool,
    exit_code: Option<i32>,
    /// The last part of stdout and stderr, so a failure can say why.
    output: String,
}

/// Run a script and wait for it.
///
/// This used to `spawn()` and return "Success" immediately, which made a script
/// with a syntax error, a missing file, a refusal to run and a successful run all
/// look identical — the toast said it worked before the interpreter had read the
/// file. It also ignored the `args` the Automation screen collects and displays.
/// Waiting is the only way the answer can be true, and a study script is short.
#[tauri::command]
fn run_native_script(executor: String, script_path: String, args: Option<Vec<String>>) -> Result<ScriptRun, String> {
    let mut cmd = if executor == "powershell" {
        let mut c = Command::new("powershell");
        c.arg("-ExecutionPolicy")
            .arg("Bypass")
            .arg("-NoProfile")
            .arg("-File")
            .arg(&script_path);
        c
    } else {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(&script_path);
        c
    };

    // Separate arguments, never interpolated into a command string: a quote or an
    // `&&` inside an argument would otherwise be re-read as shell syntax.
    for arg in args.unwrap_or_default() {
        cmd.arg(arg);
    }

    let out = cmd
        .output()
        .map_err(|e| format!("Could not run {script_path}: {e}"))?;

    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    if !err.trim().is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&err);
    }
    // A windowed app has no console, so the tail is the only way the student ever
    // sees what the script said.
    let keep = 4000usize;
    if text.len() > keep {
        let cut = text.len() - keep;
        // Never slice through a character.
        let cut = (cut..text.len()).find(|i| text.is_char_boundary(*i)).unwrap_or(text.len());
        text = text[cut..].to_string();
    }

    Ok(ScriptRun {
        ok: out.status.success(),
        exit_code: out.status.code(),
        output: text.trim().to_string(),
    })
}

/// Quick Capture overlay geometry (logical px).
/// Mini mode is a small floating shape; expanded mode is the full menu.
/// Both anchor at the top-right, sitting *under* where most apps draw their
/// window close button, so the shape never covers app chrome.
const QC_MINI_W: f64 = 44.0;
const QC_MINI_H: f64 = 44.0;
const QC_FULL_W: f64 = 380.0;
const QC_FULL_H: f64 = 460.0;
/// Gap from the screen's right edge, and how far below the top edge the shape
/// floats (below the ~40px title-bar close-button strip of a maximized app).
const QC_RIGHT_GAP: f64 = 18.0;
const QC_TOP_GAP: f64 = 58.0;

/// Position the overlay window at its anchored spot for the given size.
fn place_qc(window: &tauri::WebviewWindow, w: f64, h: f64) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("no current monitor")?;
    let scale = monitor.scale_factor();
    let mon_w = monitor.size().width as f64 / scale;
    // Positions are relative to the monitor's own origin, not to the virtual desktop:
    // on a second screen the overlay was placed relative to 0,0 and appeared over the
    // wrong monitor entirely.
    let origin = monitor.position();
    let mon_x = origin.x as f64 / scale;
    let mon_y = origin.y as f64 / scale;
    // The right edge is the monitor's own right edge; the shape floats just
    // inside it, low enough to clear a maximized app's close-button strip.
    let x = mon_x + mon_w - w - QC_RIGHT_GAP;
    let y = mon_y + QC_TOP_GAP;
    window
        .set_size(tauri::LogicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    window
        .set_position(tauri::LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Show the overlay as the mini floating shape (the "seed" form). Emits
/// `qc-mini` so the webview resets its menu state even if the shortcut was
/// pressed while the full menu was open.
///
/// **Focus is deliberately not taken, and the mini shape is made unfocusable.**
///
/// This window is `alwaysOnTop`, so on Windows activating it pulls the taskbar
/// into view over whatever is fullscreen — the exact thing a student does when
/// they open a video or a paper in fullscreen and then reach for quick capture.
/// The taskbar appearing there looks like a bug in the app rather than something
/// the overlay did, and it is why the window was made unfocusable rather than
/// merely not-focused.
///
/// The mini shape is only a button; the text field arrives when it is expanded,
/// and that is when focus is taken. So a click on the floating shape still
/// registers without disturbing fullscreen, and typing works as soon as the menu
/// is actually open.
fn show_qc_mini(window: &tauri::WebviewWindow) -> Result<(), String> {
    // Set before showing, so the very first frame is already inert.
    let _ = window.set_focusable(false);
    place_qc(window, QC_MINI_W, QC_MINI_H)?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.emit("qc-mini", ());
    Ok(())
}

/// Hide the overlay, resetting it to the mini form for next time.
fn hide_qc(window: &tauri::WebviewWindow) -> Result<(), String> {
    let _ = window.emit("qc-mini", ());
    let _ = window.set_focusable(false);
    window.hide().map_err(|e| e.to_string())
}

/// Bring the main window back.
///
/// The app lives in the tray, so the front door has to be reachable from the two
/// places a student can be: the tray menu, and the Quick Capture overlay that is
/// already on screen when they want to go and look at something properly.
#[tauri::command]
fn show_main_window(app: tauri::AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("main window not found")?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.unminimize();
    window.set_focus().map_err(|e| e.to_string())?;
    if let Some(qc) = app.get_webview_window("quick-capture") {
        let _ = hide_qc(&qc);
    }
    Ok(())
}

/// Toggle the quick-capture overlay: hidden → mini shape, visible → hidden.
#[tauri::command]
fn toggle_quick_capture(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("quick-capture")
        .ok_or("quick-capture window not found")?;
    if window.is_visible().unwrap_or(false) {
        hide_qc(&window)?;
    } else {
        show_qc_mini(&window)?;
    }
    Ok(())
}

/// Expand the mini shape into the full menu at the very same anchor point.
#[tauri::command]
fn expand_quick_capture(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("quick-capture")
        .ok_or("quick-capture window not found")?;
    place_qc(&window, QC_FULL_W, QC_FULL_H)?;
    // This is where focus *is* taken, because the menu has a text field and the
    // student is about to type in it. Making the window focusable again is what
    // lets that field take a keyboard; the mini shape stays inert.
    let _ = window.set_focusable(true);
    window.set_focus().map_err(|e| e.to_string())?;
    Ok(())
}

/// Collapse back to the mini floating shape. Skipped while hidden, so a
/// collapse racing with a hide can never surface a blank window. Focus is left
/// untouched: a click-away dismissal must not yank focus back from the app the
/// user moved to.
#[tauri::command]
fn collapse_quick_capture(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("quick-capture")
        .ok_or("quick-capture window not found")?;
    if !window.is_visible().unwrap_or(false) {
        return Ok(());
    }
    // Back to inert before the resize, so shrinking the window never has a moment
    // where an unfocusable-looking shape is still focusable. Focus itself is left
    // alone: a click-away dismissal must not yank focus back from whatever the
    // student moved on to.
    let _ = window.set_focusable(false);
    place_qc(&window, QC_MINI_W, QC_MINI_H)?;
    Ok(())
}

/// Port the reading engine listens on, kept in one place so the webview never
/// needs to know it.
#[derive(Clone)]
pub struct EnginePort(pub u16);

/// Read the schedule the reading engine exported.
///
/// Done in Rust rather than through the fs plugin on purpose: Tauri v2's fs
/// scope is deliberately narrow, and widening it to let the webview read a file
/// outside the app's own data would hand the frontend far more filesystem access
/// than this feature needs. A command keeps the permission to exactly one file,
/// with the path validated here.
#[tauri::command]
fn read_classradar_schedule(app: tauri::AppHandle, export_path: Option<String>) -> Result<String, String> {
    // An empty path means "wherever it should be", resolved in one place so
    // the webview never has to know.
    let export_path = match export_path {
        Some(p) if !p.trim().is_empty() => p,
        _ => engine_schedule_path(app),
    };
    let path = std::path::Path::new(&export_path);

    // Only ever read a file that is actually a schedule export, so a mistyped
    // setting cannot turn this into a general file read.
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if !name.eq_ignore_ascii_case("schedule.json") {
        return Err(format!(
            "Refusing to read '{name}': expected the schedule export named schedule.json"
        ));
    }

    match std::fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(e) => Err(format!(
            "No schedule export at {export_path}: {e}. Read your channels in Settings › \
             Tuition channels, then try again."
        )),
    }
}

/// The engine's runnable entry point.
///
/// `server.cjs` only *exports* the server so tests can require it without binding
/// a port; `server-launcher.cjs` is what actually calls `startServer()`. Pointing
/// the app at the library is why "Start the engine" used to report success and
/// then nothing would answer — the process exited immediately having bound nothing.
const ENGINE_ENTRY: &str = "server-launcher.cjs";

/// Where the reading engine keeps its data, relative to the project root.
///
/// Inside the project, deliberately. It used to be `%APPDATA%\ClassRadar\data`,
/// which is right for an installed app but wrong for this one: the engine is part
/// of this repository, and a reset of the machine would take the entire message
/// history, the Telegram session and the database with it. One folder beside the
/// code it belongs to means the project and its data can be backed up, moved or
/// copied as a single thing.
const DATA_SUBDIR: &str = "data";

/// Resolve the data folder inside the project.
///
/// The project root is found by walking up from the working directory, so this
/// works the same in `tauri dev` (which runs from `src-tauri/` or the root) and in
/// a packaged build, where the folder is copied in beside the executable.
fn project_data_dir(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    let mut bases: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        bases.push(cwd.clone());
        bases.push(cwd.join(".."));
    }
    if let Ok(exe) = app.path().resource_dir() {
        bases.push(exe.clone());
        bases.push(exe.join(".."));
    }

    for base in bases {
        let mut dir = base.as_path();
        // Walk up until a folder that looks like the project is found: it has a
        // `package.json` and an `engine` directory.
        for _ in 0..5 {
            if dir.join("package.json").exists() && dir.join("engine").is_dir() {
                return Some(dir.join(DATA_SUBDIR));
            }
            match dir.parent() {
                Some(p) => dir = p,
                None => break,
            }
        }
    }
    None
}

/// The one data folder: messages, database, Telegram session, schedule export.
///
/// One folder, deliberately: the messages it has read, its database, the Telegram
/// session and the schedule export all live together, so there is nothing to keep
/// in sync and one thing to back up. Resolved here and nowhere else — the schedule
/// path, the credentials file and the child's `CLASSRADAR_DATA_DIR` are all derived
/// from this, which is what stops the app and the engine from disagreeing.
#[tauri::command]
fn engine_data_dir(app: tauri::AppHandle) -> String {
    // Honour an explicit choice first, so a student can still move their history.
    if let Ok(custom) = std::env::var("THETODO_ENGINE_DATA") {
        if !custom.trim().is_empty() {
            return custom;
        }
    }
    project_data_dir(&app)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| fallback_data_dir())
}

/// Last resort if the project root cannot be found at all.
///
/// Still inside the app's own data directory rather than a guess: a second
/// location for the database is far worse than not starting, and this is the only
/// case where two locations are possible.
fn fallback_data_dir() -> String {
    std::env::var("APPDATA")
        .map(|a| std::path::Path::new(&a).join("TheToDo").join(DATA_SUBDIR).to_string_lossy().to_string())
        .unwrap_or_else(|_| ".".to_string())
}

/// The schedule export, derived from the data folder rather than guessed at
/// separately. Two independent implementations of "where is the file" is how the
/// app and the engine end up looking in different places.
#[tauri::command]
fn engine_schedule_path(app: tauri::AppHandle) -> String {
    std::path::Path::new(&engine_data_dir(app))
        .join("schedule.json")
        .to_string_lossy()
        .to_string()
}

/// Launch the engine as a plain child process.
///
/// A Tauri sidecar needs a bundled binary per platform, which is not built yet.
/// Spawning the Node bundle directly does the same job for a student running this
/// on their own machine, which is the only case that matters today, and it keeps
/// the failure message specific when Node is not installed.
///
/// Output goes to `engine.log` in the data folder rather than to null: when the
/// engine dies on startup the only honest thing to do is say what it printed,
/// instead of reporting a pid and leaving the student to guess.
///
/// The child handle is kept in managed state (see `EngineChild`). The previous
/// version dropped it on the next line, so nothing could stop the engine when the
/// window closed: it kept running with Telegram connected and SQLite open, and the
/// next launch spawned a second one that died on `EADDRINUSE` while the panel
/// reported success because the *old* engine was still answering the health check.
#[tauri::command]
fn engine_launch(
    app: tauri::AppHandle,
    engine_path: String,
    port: u16,
    data_dir: String,
) -> Result<u32, String> {
    use std::process::{Command, Stdio};

    let entry = std::path::Path::new(&engine_path);
    if !entry.exists() {
        return Err(format!("No engine at {engine_path}"));
    }
    if entry.file_name().and_then(|n| n.to_str()) != Some(ENGINE_ENTRY) {
        return Err(format!(
            "Refusing to launch {engine_path}: the runnable engine is {ENGINE_ENTRY}, and \
             server.cjs is a library that exits without starting anything."
        ));
    }

    // Make sure the data folder exists before the child inherits it, so a missing
    // parent is reported as a clear permission problem instead of a stack trace
    // from inside the engine.
    if let Err(e) = std::fs::create_dir_all(&data_dir) {
        return Err(format!(
            "The data folder {} could not be created: {e}. Pick a different folder in \
             Settings › Tuition channels.",
            data_dir
        ));
    }

    let log_path = std::path::Path::new(&data_dir).join("engine.log");
    // Keep the log bounded. It was opened append-only on every launch and never
    // truncated, so it grew for the life of the install and `engine_log_tail` read
    // the whole thing into memory just to show the last twenty lines.
    const LOG_LIMIT: u64 = 1_000_000;
    if std::fs::metadata(&log_path).map(|m| m.len() > LOG_LIMIT).unwrap_or(false) {
        let _ = std::fs::rename(&log_path, log_path.with_extension("log.1"));
    }

    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| format!("Could not open the engine log in {data_dir}: {e}"))?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    let child = Command::new("node")
        .arg(&entry)
        .env("CLASSRADAR_PORT", port.to_string())
        .env("CLASSRADAR_DATA_DIR", &data_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|e| {
            format!(
                "Could not start the engine: {e}. Node needs to be installed and on the PATH."
            )
        })?;

    let pid = child.id();
    // Remember it, so quitting the app can end it. Replacing the old handle drops
    // the previous `Child`, which on Windows leaves that process running — that is
    // why the last one is killed explicitly first.
    let state = app.state::<EngineChild>();
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut old) = guard.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        *guard = Some(child);
    }

    Ok(pid)
}

/// The tail of the engine log, so a failed start can say what went wrong.
///
/// Reads the last 16 KB rather than the file. Showing twenty lines used to cost
/// memory proportional to the age of the install, because nothing ever truncated
/// the log.
#[tauri::command]
fn engine_log_tail(app: tauri::AppHandle) -> String {
    use std::io::{Read, Seek, SeekFrom};

    let path = std::path::Path::new(&engine_data_dir(app)).join("engine.log");
    let mut file = match std::fs::File::open(&path) {
        Ok(f) => f,
        Err(_) => return String::new(),
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    const WINDOW: u64 = 16_384;
    if len > WINDOW && file.seek(SeekFrom::Start(len - WINDOW)).is_err() {
        return String::new();
    }
    // Read bytes, not a String: seeking to `len - WINDOW` lands mid-character as soon
    // as a log line contains non-ASCII (Sinhala is logged constantly), and
    // `read_to_string` then failed with InvalidData — returning an empty diagnostic
    // exactly when a student needed to know why the engine would not start.
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let buf = String::from_utf8_lossy(&bytes).to_string();
    // A partial first line from the seek is dropped rather than shown mangled.
    let body = if len > WINDOW {
        buf.split_once('\n').map(|(_, rest)| rest).unwrap_or(&buf)
    } else {
        &buf[..]
    };
    let lines: Vec<&str> = body.lines().filter(|l| !l.trim().is_empty()).collect();
    let start = lines.len().saturating_sub(20);
    lines[start..].join("\n")
}

/// The engine process this app started, if any.
///
/// Managed so `ExitRequested` can end it: a study planner that leaves a Node
/// process running after the window closes is holding the database open and the
/// Telegram session logged in.
pub struct EngineChild(pub std::sync::Mutex<Option<std::process::Child>>);

impl Drop for EngineChild {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// Where the reading engine's bundle is.
///
/// The engine is part of this project, so it ships beside the app rather than in
/// a separate install. In a bundle that is the resource directory; in
/// `tauri dev` it is the working directory. Resolving it here rather than in the
/// webview means one place knows, and the frontend never hard-codes a path.
#[tauri::command]
fn engine_bundle_path(app: tauri::AppHandle) -> Result<String, String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();

    // Bundled: resources are resolved relative to the executable.
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("engine").join("dist").join(ENGINE_ENTRY));
        candidates.push(dir.join(ENGINE_ENTRY));
    }
    // Development: the working directory is the project root or src-tauri.
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("engine").join("dist").join(ENGINE_ENTRY));
        candidates.push(cwd.join("..").join("engine").join("dist").join(ENGINE_ENTRY));
        candidates.push(
            cwd.join("..")
                .join("..")
                .join("engine")
                .join("dist")
                .join(ENGINE_ENTRY),
        );
    }

    for c in &candidates {
        if c.exists() {
            return Ok(c.to_string_lossy().to_string());
        }
    }
    Err(format!(
        "The reading engine is not built. Run `npm run build:engine`. Looked in: {}",
        candidates
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join(", ")
    ))
}

/// A shared client for talking to the reading engine, with a timeout.
///
/// **The timeout is the whole point of this function.** Without one, `engine_alive`
/// blocks for as long as the operating system takes to give up on a dead local
/// port — measured at well over a minute — and `engine_alive` is the very first
/// thing the app does when it launches, before it will start the engine. So after a
/// session that ended with the engine killed rather than closed, the app would sit
/// there for two minutes deciding whether the engine was running, and the Settings
/// panel would say "starting" the whole time without ever having tried.
///
/// It is also intermittent, which is what makes it maddening: it depends on
/// whether the last engine exited cleanly, not on anything the student did.
///
/// One client rather than one per call, because building one is not free and these
/// are called on a poll.
fn engine_client() -> &'static reqwest::Client {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            // Long enough for a normal request against a local process, far short
            // of anything a student would sit and wait through.
            .timeout(std::time::Duration::from_secs(8))
            .connect_timeout(std::time::Duration::from_secs(2))
            .build()
            .unwrap_or_default()
    })
}

/// Talk to the reading engine from Rust.
///
/// The engine stays a separate process on its own port. Forwarding through a
/// command keeps the URL and the port in one place, means the webview never
/// needs a CORS exemption or to know where the engine is, and gives a single
/// place to answer "is it even running?".
#[tauri::command]
async fn engine_request(
    state: tauri::State<'_, EnginePort>,
    path: String,
    method: String,
    body: Option<String>,
) -> Result<String, String> {
    // The frontend writes routes as they read in the API docs ("/api/state"), so
    // a leading slash is the normal case, not an attack. What must be impossible
    // is escaping /api or walking up the tree, so the path is normalised to a
    // bare "api/..." and then checked against exactly that.
    let route = path.trim().trim_start_matches('/');
    if route.is_empty() || route.contains("..") || route.contains('\\') {
        return Err(format!("Refusing to proxy '{path}': only /api/* routes are allowed."));
    }
    if !route.starts_with("api/") {
        return Err(format!("Refusing to proxy '{path}': only /api/* routes are allowed."));
    }

    let client = engine_client();
    let url = format!("http://127.0.0.1:{}/{}", state.0, route);
    let m = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
        .map_err(|e| format!("Bad method: {e}"))?;

    let mut req = client.request(m, &url);
    // Every request from the app names itself. The engine refuses mutations that do
    // not, because a web page on this machine can otherwise POST to the loopback
    // port with a "simple" request that CORS never gets a chance to stop — and some
    // of those routes delete rows.
    req = req.header("x-thetodo-client", "app");
    if let Some(b) = body {
        req = req
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(b);
    }

    let res = req
        .send()
        .await
        .map_err(|e| format!("The reading engine is not reachable on port {}: {e}", state.0))?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Engine said {status}: {text}"));
    }
    Ok(text)
}

/// Whether anything is listening for the engine, so the UI can say so plainly
/// instead of every panel failing with a connection error.
///
/// **This is the first thing the app does on launch**, before it will start the
/// engine, so a hang here is a hang on everything. It shares the client that has a
/// two-second connect timeout — see `engine_client`. Without that, a dead port left
/// half-open by a killed engine kept this call blocked for over a minute, and the
/// Settings panel said "starting" the whole time without ever having tried.
#[tauri::command]
async fn engine_alive(state: tauri::State<'_, EnginePort>) -> Result<bool, String> {
    Ok(engine_client()
        .get(format!("http://127.0.0.1:{}/api/health", state.0))
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false))
}

/// Telegram API credentials, masked.
///
/// One file, in the one data folder, which the engine reads on its next
/// connection. The environment still wins so a developer can override without
/// touching anything, and the app can set them while the engine is down.
#[tauri::command]
fn engine_credentials(app: tauri::AppHandle) -> Result<String, String> {
    let file = std::path::Path::new(&engine_data_dir(app)).join("telegram-credentials.json");
    let from_settings = if file.exists() {
        Some(std::fs::read_to_string(&file).map_err(|e| e.to_string())?)
    } else {
        None
    };

    // Built from characters, not byte offsets. `&t[..5]` panics whenever byte 5 is
    // not a character boundary, and this command is the one that loads the whole
    // Settings pane — so one non-ASCII character in a pasted hash is enough to
    // make the panel fail to open, with no explanation anywhere.
    let mask = |s: &str| -> String {
        let t = s.trim();
        let chars: Vec<char> = t.chars().collect();
        if chars.is_empty() {
            return String::new();
        }
        if chars.len() <= 10 {
            format!("{}…", chars.iter().collect::<String>())
        } else {
            let head: String = chars[..5].iter().collect();
            let tail: String = chars[chars.len() - 4..].iter().collect();
            format!("{head}…{tail}")
        }
    };

    let (source, id, hash): (&str, String, String) = if let Some(text) = &from_settings {
        let v: serde_json::Value = serde_json::from_str(text)
            .map_err(|e| format!("telegram-credentials.json is not valid JSON: {e}"))?;
        (
            "settings",
            v.get("apiId")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            v.get("apiHash")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
        )
    } else if !std::env::var("TG_API_ID").unwrap_or_default().is_empty() {
        (
            "environment",
            std::env::var("TG_API_ID").unwrap_or_default(),
            std::env::var("TG_API_HASH").unwrap_or_default(),
        )
    } else {
        ("none", String::new(), String::new())
    };

    Ok(serde_json::json!({
        "configured": !id.is_empty(),
        "source": source,
        "apiId": mask(&id),
        "apiHash": mask(&hash),
        "file": file.to_string_lossy(),
    })
    .to_string())
}

/// Save Telegram API credentials for the reading engine to use on next launch.
#[tauri::command]
fn engine_credentials_save(app: tauri::AppHandle, api_id: String, api_hash: String) -> Result<String, String> {
    let dir = engine_data_dir(app);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {dir}: {e}"))?;

    let api_id = api_id.trim().to_string();
    let api_hash = api_hash.trim().to_string();

    // Clearing both is a legitimate state — the student removes them rather than
    // leaving a stale key that no longer works.
    if api_id.is_empty() && api_hash.is_empty() {
        let path = std::path::Path::new(&dir).join("telegram-credentials.json");
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| format!("Could not clear {path:?}: {e}"))?;
        }
        return Ok("Cleared. The engine will not sign in to Telegram until you add them again.".into());
    }

    if api_id.is_empty() || api_hash.is_empty() {
        return Err("Both the API ID and the API hash are needed. Get them from my.telegram.org.".into());
    }

    let body = serde_json::json!({ "apiId": api_id, "apiHash": api_hash });
    std::fs::write(
        std::path::Path::new(&dir).join("telegram-credentials.json"),
        body.to_string(),
    )
    .map_err(|e| format!("Could not write the credentials: {e}"))?;

    Ok("Saved. The engine picks these up the next time it connects.".into())
}

/// Set only by the tray's Quit item, so closing the window can hide it while a real
/// quit still exits. Without this, one flag would turn "close" into "quit" for
/// everybody, which is the bug this feature exists to fix in reverse.
static QUITTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn main() {
    // Global shortcut: Ctrl+Shift+X toggles the Quick Capture overlay from anywhere.
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyX);

    tauri::Builder::default()
        .plugin(
            ShortcutBuilder::new()
                .with_shortcut(shortcut)
                .expect("failed to register Ctrl+Shift+X shortcut")
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if let Some(window) = app.get_webview_window("quick-capture") {
                            if window.is_visible().unwrap_or(false) {
                                let _ = window.hide();
                            } else {
                                let _ = show_qc_mini(&window);
                            }
                        }
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            run_native_script,
            toggle_quick_capture,
            expand_quick_capture,
            collapse_quick_capture,
            read_classradar_schedule,
            engine_bundle_path,
            engine_data_dir,
            engine_schedule_path,
            engine_log_tail,
            engine_request,
            engine_alive,
            engine_launch,
            engine_credentials,
            engine_credentials_save,
            show_main_window
        ])
        .manage(EnginePort(std::env::var("CLASSRADAR_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(5188)))
        .manage(EngineChild(std::sync::Mutex::new(None)))
        .setup(|app| {
            /*
             * The tray icon, and the reason the app survives a close.
             *
             * Closing the window used to end the process outright, and with it the
             * reading engine, so a student who closed the app had no way back short of
             * finding it in a Start menu they had already forgotten about — there was
             * nothing on screen, no icon, no running app to click. The tray is the
             * front door: one click restores the window, and the only way to end the
             * app is the item that says so.
             */
            use tauri::menu::{Menu, MenuItem};
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

            let open = MenuItem::with_id(app, "open", "Open TheToDo", true, None::<&str>)?;
            let capture = MenuItem::with_id(app, "capture", "Quick capture", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit TheToDo", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &capture, &quit])?;

            let mut builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("TheToDo — your study planner")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        let _ = show_main_window(app.clone());
                    }
                    "capture" => {
                        if let Some(window) = app.get_webview_window("quick-capture") {
                            let _ = show_qc_mini(&window);
                        }
                    }
                    "quit" => {
                        QUITTING.store(true, std::sync::atomic::Ordering::SeqCst);
                        if let Some(state) = app.try_state::<EngineChild>() {
                            if let Ok(mut guard) = state.0.lock() {
                                if let Some(mut child) = guard.take() {
                                    let _ = child.kill();
                                    let _ = child.wait();
                                }
                            }
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    // A left click is the obvious thing to try, so it does the obvious
                    // thing. The menu stays on the right button.
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let _ = show_main_window(tray.app_handle().clone());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                builder = builder.icon(icon);
            }
            builder.build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the application")
        .run(|app, event| {
            // Closing the window hides the app rather than ending it: the reading
            // engine keeps its place in the queue, and the tray icon is how the
            // student comes back. Quit, from the tray, is the way out.
            if let tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { api, .. }, .. } = &event {
                if label == "main" && !QUITTING.load(std::sync::atomic::Ordering::SeqCst) {
                    api.prevent_close();
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.hide();
                    }
                }
            }
            // The engine is this app's child, so ending the app ends it. Without
            // this the Node process outlived the window on every single close.
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
                if let Some(state) = app.try_state::<EngineChild>() {
                    if let Ok(mut guard) = state.0.lock() {
                        if let Some(mut child) = guard.take() {
                            let _ = child.kill();
                            let _ = child.wait();
                        }
                    }
                }
            }
        });
}

