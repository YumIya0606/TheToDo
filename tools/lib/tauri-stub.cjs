/**
 * The stand-in for Tauri, shared by every harness that drives the interface.
 *
 * The app cannot run in a plain browser: every `invoke` rejects, and the first
 * screen that asks the engine whether it is alive renders an error instead of itself.
 * So the probes install this before the app's own modules load.
 *
 * It lives here rather than inside one probe because two harnesses need it — the
 * screen probe and the cold-start check — and because lifting it out of a template
 * literal is impossible: the literal contains multi-line `${...}` interpolations, so
 * the source text is not the string it produces. One copy, evaluated once.
 */
const os = require('node:os');
const path = require('node:path');

const STUB = `
(() => {
  const ok = (v) => JSON.stringify(v ?? null);
  const dataDir = ${JSON.stringify(
    path.join(process.env.APPDATA || os.homedir(), 'ClassRadar', 'data')
  )};
  const schedulePath = dataDir + '\\\\schedule.json';

  // A schedule export shaped exactly like the engine's, so the Classes screen
  // renders real content rather than an empty state. The count keys and the notes
  // array are taken from the engine's own export type — a stub that omits a field
  // the screen reads makes the harness lie about the product.
  // Dates relative to today, not frozen in the past. The stub used to carry fixed
  // October dates, so every screenshot showed announcements eleven weeks old under
  // "RECENT" beside an export timestamp of today — which reads as a product bug and
  // hid whether the screen orders or labels dates correctly.
  const dayAgo = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
  };

  const events = [
    // No end time, because that is what a real export looks like: 22 of 22 events
    // from the engine carried endTime: null, and a stub that always had one hid the
    // fact that "Add to Planner" never rendered at all.
    { id: 1, subject: 'physics', classType: 'paper', title: '2027 Physics Paper 02',
      date: dayAgo(3), startTime: '07:00', endTime: null, status: 'scheduled',
      isFullSyllabus: true, note: 'Attempt all questions.', action: 'Attempt the paper',
      urgency: 'high', confidence: 0.9, links: [{ kind: 'zoom', url: 'https://zoom.us/j/1' }], sources: [] },
    // With a range, so the time column is exercised at its widest and the status has
    // a value that needs translating.
    { id: 2, subject: 'physics', classType: 'theory', title: 'Physics Theory Class',
      date: dayAgo(2), startTime: '15:00', endTime: '19:00', status: 'rescheduled',
      isFullSyllabus: false, note: '', action: null, urgency: 'normal', confidence: 0.9,
      links: [], sources: [] },
  ];
  const exportData = {
    generatedAt: Date.now(),
    generatedAtIso: new Date().toISOString(),
    timezone: 'Asia/Colombo',
    range: { from: dayAgo(14), to: dayAgo(-7) },
    counts: { events: 2, upcoming: 2, boosterPosts: 1, links: 1, messages: 1302, understood: 1180 },
    events,
    boosterPlan: [{ kind: 'theory', tute: 'Sound Intensity', episode: 307, questions: [22, 27, 30],
      questionCount: 3, headline: 'Physics theory questions assigned', original: 'Sinhala text',
      postedAt: dayAgo(4), confidence: 0.9, links: [] }],
    notes: [],
  };

  const answers = {
    engine_alive: true,
    engine_data_dir: dataDir,
    engine_schedule_path: schedulePath,
    engine_bundle_path: 'D:/PROJECTS/TheToDo/test/engine/dist/server-launcher.cjs',
    engine_log_tail: '',
    read_classradar_schedule: JSON.stringify(exportData),
    engine_credentials: JSON.stringify({ configured: true, source: 'settings file',
      apiId: '317…', apiHash: '4ebd…f5cb', file: dataDir + '/telegram-credentials.json' }),
    engine_state: { mode: 'mtproto', authenticated: true, mtprotoConfigured: true,
      sessionStored: true, providerReady: true, pendingAnalysis: 0,
      settings: { provider: 'nvidia', model: 'nvidia/nemotron-3-super-120b-a12b' },
      channels: [] },
    engine_channels: [
      { id: 1, username: 'RD27T', title: '2027 THEORY | COMBINED MATHS', subject: 'combined_maths',
        teacher: 'Ruwan Darshana', kind: 'theory', accent: '#3b82f6', enabled: 1,
        last_sync_at: Date.now(), last_scanned_id: 2490, member_count: 12700 },
      { id: 4, username: 'DU27T', title: '2027 Physics Theory', subject: 'physics',
        teacher: 'Dr Darshana Ukuwela', kind: 'theory', accent: '#6366f1', enabled: 1,
        last_sync_at: Date.now(), last_scanned_id: 3336, member_count: null },
    ],
    engine_channel_stats: { '1': { id: 1, messages: 700, understood: 640, rulesOnly: 60, failed: 0,
      oldest: 1, newest: 2, events: 40, links: 300 },
      '4': { id: 4, messages: 602, understood: 540, rulesOnly: 62, failed: 0,
      oldest: 1, newest: 2, events: 30, links: 350 } },
    engine_connections: JSON.stringify([
      { id: 'nvidia', name: 'NVIDIA NIM (free tier)', kind: 'builtin', model: 'nvidia/nemotron-3-super-120b-a12b',
        active: true, requiresKey: true, removable: false,
        keys: [{ id: 'k1', label: 'main', masked: 'nvapi-…', status: 'active', used: 10, ok: 10, coolingDown: false }],
        keySummary: { total: 1, available: 1, rateLimited: 0, invalid: 0 },
        models: [{ id: 'nvidia/nemotron-3-super-120b-a12b' }] },
      { id: 'gemini', name: 'Google Gemini', kind: 'builtin', model: 'gemini-flash-latest',
        active: false, requiresKey: true, removable: false, keys: [],
        keySummary: { total: 0, available: 0, rateLimited: 0, invalid: 0 }, models: [] },
    ]),
  };

  /**
   * A real event bus, in one page.
   *
   * The app's two windows talk through Tauri events, and the stub used to answer
   * listen/unlisten with 0 and drop everything on the floor. That made the whole
   * Quick Capture path untestable — the overlay emitted into nothing and no probe
   * could tell a delivered capture from a lost one. Listeners now register, emit
   * records and dispatches, and window.__probeEmit lets a test play the part of the
   * other window.
   */
  const listeners = new Map();
  const dispatch = (name, payload) => {
    const ids = listeners.get(name) || [];
    for (const id of ids) {
      const fn = window['_' + id];
      if (typeof fn === 'function') {
        try { fn({ event: name, id: 0, payload }); } catch (err) { console.error(err); }
      }
    }
    return ids.length;
  };
  window.__emitted = [];
  window.__probeEmit = (name, payload) => dispatch(name, payload);

  const invoke = (cmd, args) => {
    // Tauri plugin commands are namespaced, and the event plugin is used by the
    // app shell on every screen.
    if (cmd === 'plugin:event|listen') {
      const list = listeners.get(args && args.event) || [];
      list.push(args && args.handler);
      listeners.set(args && args.event, list);
      return Promise.resolve(list.length);
    }
    if (cmd === 'plugin:event|unlisten') {
      // Tauri identifies a listener by id; the handler id is only used on listen.
      const drop = (args && (args.eventId ?? args.handler));
      const list = (listeners.get(args && args.event) || []).filter((id) => id !== drop);
      listeners.set(args && args.event, list);
      return Promise.resolve(0);
    }
    if (cmd === 'plugin:event|emit') {
      window.__emitted.push({ event: args && args.event, payload: args && args.payload });
      dispatch(args && args.event, args && args.payload);
      return Promise.resolve(0);
    }
    // Window commands the overlay uses after a capture. Answering them keeps the
    // overlay's own window from throwing a page exception mid-flow.
    if (cmd === 'plugin:window|hide' || cmd === 'plugin:window|show'
        || cmd === 'plugin:window|set_focus' || cmd === 'plugin:window|unminimize') return Promise.resolve(null);
    if (cmd in answers) return Promise.resolve(answers[cmd]);
    // Anything unstubbed fails loudly rather than resolving silently, so the
    // probe reports what the screen was actually missing.
    return Promise.reject(new Error('probe: no stub for ' + cmd));
  };
  const transformCallback = (cb) => { const id = Math.random(); window['_' + id] = cb; return id; };
  const noop = () => Promise.resolve();

  // The internals object is the real contract: Tauri v2's core module talks to
  // it. Everything else is created defensively, because a stub that throws while
  // installing itself would leave the page with no Tauri at all and every screen
  // would fail for the wrong reason.
  window.__TAURI_INTERNALS__ = { invoke, transformCallback, metadata: { currentWindow: { label: 'main' } } };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: noop };
  window.__TAURI__ = window.__TAURI__ || {};
  window.__TAURI__.event = { listen: () => Promise.resolve(() => {}), emit: noop, TauriEventEmitter: class {} };
  window.__TAURI__.core = { invoke, transformCallback, Channel: class {} };
  window.__TAURI__.webview = { getCurrentWebview: () => ({ emit: noop, label: 'main' }) };
  window.__TAURI__.webviewWindow = { getCurrentWebview: () => ({ emit: noop, label: 'main' }) };
  window.__TAURI__.window = { getCurrentWindow: () => ({ emit: noop, label: 'main' }) };
  window.__TAURI__.path = { appDataDir: () => Promise.resolve(dataDir) };
  window.__TAURI__.notification = { isPermissionGranted: () => Promise.resolve(false), requestPermission: () => Promise.resolve('denied'), sendNotification: noop };
  window.__TAURI__.fs = { readTextFile: () => Promise.reject(new Error('probe: no fs stub')) };
  window.__TAURI__.dialog = { open: () => Promise.resolve(null), save: () => Promise.resolve(null) };
})();
`;

module.exports = { STUB };
