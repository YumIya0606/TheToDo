TheToDo 2.0.0 — a study planner for A/L, and the reading engine that feeds it
=============================================================================

  TheToDo_2.0.0_x64-setup.exe   Installer (Windows 10/11, 64-bit). Run it.
  TheToDo_2.0.0_x64_en-US.msi   The same app as an MSI, for an installer you
                                can deploy or repair through Windows' own tools.

Everything you write stays on this machine. There is no account and no server,
and the app makes no network calls except to the AI provider you choose.


BEFORE YOU START — one thing to install
---------------------------------------
The reading engine needs Node.js (18 or newer) on the PATH. Without it the app
runs fine, but the Classes screen cannot read your tuition channels.

    https://nodejs.org  →  the LTS download

The engine is not a separate program you install: the app starts it and stops it.


THE TRAY ICON — how to get back in
----------------------------------
Closing the window does not close the app. TheToDo keeps running in the tray (the
row of small icons at the right of the taskbar), because the reading engine should
not lose its place every time you look at something else.

  Left-click the tray icon   bring the window back
  Right-click it             Open TheToDo · Quick capture · Quit TheToDo
  Ctrl+Shift+X               the Quick Capture overlay, from anywhere

Quick Capture has its own "Open TheToDo" button, so the usual path — jot
something down, then go and look at the list — never needs the tray.

Quit TheToDo, from the tray menu, is the only way to end the app. It stops the
engine with it.

FIRST RUN
---------
1.  Settings → Tuition channels → add your Telegram API ID and hash
    (from https://my.telegram.org) if you want the three channels that need an
    account. The three public ones work without.
2.  Settings → AI connections → add a key. Google Gemini has a free tier that
    needs no payment details, which is the one to start with.
3.  Settings → Automatic backup → switch it on and choose a file. Then nothing
    you do depends on remembering to export.

Where your data lives
---------------------
  The app's own data   the WebView's local storage for com.thetodo.desktop
  The engine's data    the folder shown in Settings → Data & backup, which
                       holds the message database, the Telegram session and
                       schedule.json

A JSON backup copies everything the app knows. The engine's own folder is shown
next to it so you can copy the history as well.


Verifying this build
--------------------
From the repository, with the app running:

  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333" \
    thetodo.exe &
  node tools/probes/installed.cjs --health
  node tools/probes/installed.cjs --zoom=1.3

That reports whether anything overflows its window, and writes a screenshot from
inside the real app. (`PrintWindow` on a WebView2 window gives a cropped image at
a non-100% display scale, which is a capture artefact and looks like a bug.)

Built from commit: see `git log -1` in the repository (v2.0.0, December 2026).
