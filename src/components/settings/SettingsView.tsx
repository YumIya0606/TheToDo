import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Radio,
  RefreshCw,
  Sparkles,
  LayoutGrid,
  Moon,
  Bell,
  Database,
  Info,
  Palette,
  Sliders,
  ChevronRight,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { ChannelsPanel } from '@/components/classes/ChannelsPanel';
import { EngineConnectionsPanel } from './EngineConnectionsPanel';
import { TelegramCredentials, TelegramSignIn } from './TelegramCreds';
import { ReadingWindowControl } from './ReadingWindowControl';
import { GroupChatterNote } from './GroupChatterNote';
import { EngineStatus } from '@/components/classes/EngineStatus';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUIStore } from '@/stores/uiStore';
import { usePlannerStore, commitmentDuration } from '@/stores/plannerStore';
import { useScheduleFeed } from '@/lib/useSchedule';
import { engine, engineAlive, engineSchedulePath, type EngineState } from '@/lib/engine';
import { notify } from '@/lib/notify';
import { Toggle } from '@/components/common/Toggle';
import { cn } from '@/lib/utils';

/**
 * One place for everything, with sections rather than a scroll of unrelated cards.
 *
 * The screen used to be a narrow single column of seven separate cards, two of
 * which described a separate app that no longer exists. It now uses the same
 * card language as the planner and the boosters, and a section rail so each
 * area is findable in one click instead of by hunting.
 */
type SectionId = 'channels' | 'connections' | 'telegram' | 'study' | 'appearance' | 'notifications' | 'data' | 'about';

const SECTIONS: Array<{ id: SectionId; label: string; blurb: string; icon: LucideIcon }> = [
  { id: 'channels', label: 'Tuition channels', blurb: 'What is being read, and how far', icon: Radio },
  { id: 'connections', label: 'AI connections', blurb: 'Providers, models and keys', icon: Sparkles },
  { id: 'telegram', label: 'Telegram account', blurb: 'Sign-in and API credentials', icon: LayoutGrid },
  { id: 'study', label: 'Planner & study', blurb: 'Subjects, intensity, reminders', icon: Sliders },
  { id: 'appearance', label: 'Appearance', blurb: 'Theme and density', icon: Palette },
  { id: 'notifications', label: 'Notifications', blurb: 'What reaches you, and when', icon: Bell },
  { id: 'data', label: 'Data & backup', blurb: 'Export, restore, auto-backup', icon: Database },
  { id: 'about', label: 'About', blurb: 'Version and what this is', icon: Info },
];

export function SettingsView() {
  const [section, setSection] = useState<SectionId>('channels');
  /**
   * Bumped by anything that changes what the engine is doing, so the About panel
   * re-reads once for a real reason instead of polling itself.
   */
  const [engineVersion, setEngineVersion] = useState(0);
  const feed = useScheduleFeed();

  const current = useMemo(() => SECTIONS.find((s) => s.id === section)!, [section]);
  const Icon = current.icon;

  return (
    <div className="space-y-7 pb-16">
      <PageHeader title="Settings" subtitle="Everything the app reads, writes and asks of you." />

      <div className="grid gap-6 lg:grid-cols-[236px_minmax(0,1fr)] items-start">
        {/* Section rail. Wide, clickable, and it never scrolls away on its own. */}
        <nav className="lg:sticky lg:top-4 rounded-2xl border border-slate-800 bg-[#060f1c]/50 p-2">
          {SECTIONS.map((s) => {
            const on = s.id === section;
            return (
              <button
                key={s.id}
                onClick={() => setSection(s.id)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-colors',
                  on ? 'bg-cyan-500/12 text-cyan-200' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                )}
              >
                <s.icon className={cn('h-4 w-4 shrink-0', on ? 'text-cyan-400' : 'text-slate-600')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-medium truncate">{s.label}</span>
                  <span className="block text-[10.5px] text-slate-600 truncate">{s.blurb}</span>
                </span>
                {on && <ChevronRight className="h-3.5 w-3.5 text-cyan-500/60 shrink-0" />}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-4">
          <section className="rounded-2xl border border-slate-800 bg-[#060f1c]/50 p-6">
            <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2 mb-1">
              <Icon className="h-4 w-4 text-cyan-400" />
              {current.label}
            </h3>
            <p className="text-xs text-slate-500 mb-5">{describe(section)}</p>

            <motion.div
              key={section}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
            >
              {section === 'channels' && (
                <div className="space-y-6">
                  <EngineStatus onFinished={feed.refresh} />
                  <ReadingWindowControl
                    onChanged={() => {
                      feed.refresh();
                      setEngineVersion((v) => v + 1);
                    }}
                  />
                  <GroupChatterNote onChanged={feed.refresh} />
                  <ChannelsPanel onChanged={feed.refresh} onOpenSettings={() => setSection('connections')} />
                </div>
              )}
              {section === 'connections' && <EngineConnectionsPanel onRefresh={feed.refresh} />}
              {section === 'telegram' && (
                <div className="space-y-7">
                  <TelegramCredentials onChanged={feed.refresh} />
                  <div className="pt-6 border-t border-white/10 space-y-2.5">
                    <p className="text-sm font-semibold text-slate-200">Sign in</p>
                    <TelegramSignIn onChanged={feed.refresh} />
                  </div>
                </div>
              )}
              {section === 'study' && <StudySection />}
              {section === 'appearance' && <AppearanceSection />}
              {section === 'notifications' && <NotificationsSection onSectionChange={setSection} />}
              {section === 'data' && <DataSection onRefresh={feed.refresh} />}
              {section === 'about' && <AboutSection refreshKey={engineVersion} />}
            </motion.div>
          </section>
        </div>
      </div>
    </div>
  );
}

function describe(id: SectionId): string {
  switch (id) {
    case 'channels':
      return 'Every channel the engine reads, how far each has got, and how much of it the model actually understood.';
    case 'connections':
      return 'Which AI reads your messages. Free tiers cap requests per key, so more than one key per connection is the single most effective thing you can do.';
    case 'telegram':
      return 'Three of your six channels publish no public preview, so they need your account. Credentials are stored in the same folder as your messages.';
    case 'study':
      return 'What the planner divides your free time between. These numbers decide your daily goal, so they are worth getting right once.';
    case 'appearance':
      return 'How the app looks. Dark and light, and the density of the list screens.';
    case 'notifications':
      return 'Task reminders, study reminders and desktop alerts, with quiet hours so nothing wakes you at 2am.';
    case 'data':
      return 'Everything is stored on this machine. Export a backup before anything risky, and turn on auto-backup so you never have to remember.';
    case 'about':
      return 'What this is, and what it is made of.';
  }
}

/* ------------------------------------------------------------- study */

function StudySection() {
  const enabledSubjects = usePlannerStore((s) => s.enabledSubjects);
  const weakSubjects = usePlannerStore((s) => s.weakSubjects);
  const studyRatio = usePlannerStore((s) => s.studyRatio);
  const toggleSubject = usePlannerStore((s) => s.toggleSubject);
  const toggleWeak = usePlannerStore((s) => s.toggleWeak);
  const setStudyRatio = usePlannerStore((s) => s.setStudyRatio);
  const onboarded = usePlannerStore((s) => s.onboarded);
  const setOnboarded = usePlannerStore((s) => s.setOnboarded);
  const commitments = usePlannerStore((s) => s.commitments);

  const weeklyFree = useMemo(() => {
    // Average free minutes across the weekdays that have any commitments, so the
    // intensity slider has a real number to be read against rather than looking
    // arbitrary. Sleep is excluded: it is not time the student is spending on
    // tuition, and including it would make the goal look much smaller than it is.
    const withDays = commitments.filter((c) => c.days.length > 0);
    const daySet = new Set(withDays.flatMap((c) => c.days));
    const dayCount = Math.max(daySet.size, 1);
    const busyPerDay = withDays
      .filter((c) => !/sleep/i.test(c.label))
      .reduce((sum, c) => sum + c.days.length * commitmentDuration(c), 0) / dayCount;
    return Math.max(0, Math.round(1440 - busyPerDay));
  }, [commitments]);

  return (
    <div className="space-y-7">
      <div>
        <p className="text-sm font-semibold text-slate-200 mb-1">Study intensity</p>
        <p className="text-[11.5px] text-slate-500 mb-3 leading-relaxed">
          The share of your free time that goes to studying, not classes, sleep or eating. This is the
          number your daily goal is calculated from, so changing it changes the goal on every day.
        </p>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={10}
            max={95}
            step={5}
            value={Math.round(studyRatio * 100)}
            onChange={(e) => setStudyRatio(Number(e.target.value) / 100)}
            className="flex-1 accent-cyan-400"
            aria-label="Study intensity percentage"
          />
          <span className="text-lg font-bold text-white tabular-nums w-14 text-right">
            {Math.round(studyRatio * 100)}%
          </span>
        </div>
        <p className="text-[11px] text-slate-500 mt-2 tabular-nums">
          On a day with {Math.floor(weeklyFree / 60)}h {weeklyFree % 60}m free, that is a goal of{' '}
          <span className="text-cyan-300">
            {Math.floor((weeklyFree * studyRatio) / 60)}h {Math.round((weeklyFree * studyRatio) % 60)}m
          </span>
          .
        </p>
      </div>

      <div className="pt-6 border-t border-white/10">
        <p className="text-sm font-semibold text-slate-200 mb-1">Subjects</p>
        <p className="text-[11.5px] text-slate-500 mb-3">
          Turn one off to stop planning time for it. Mark one weak to give it a double share.
        </p>
        <div className="grid sm:grid-cols-2 gap-1.5">
          {enabledSubjects.map((s) => {
            const on = enabledSubjects.includes(s);
            const weak = weakSubjects.includes(s);
            return (
              <div
                key={s}
                className={cn(
                  'flex items-center gap-2 rounded-xl border px-3 py-2',
                  on ? 'border-white/10 bg-white/[0.03]' : 'border-white/5 bg-transparent opacity-60'
                )}
              >
                <span className="flex-1 text-[12px] text-slate-200">{s}</span>
                <button
                  onClick={() => toggleWeak(s)}
                  className={cn(
                    'px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors',
                    weak
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'border-slate-700 text-slate-600 hover:text-amber-300'
                  )}
                >
                  weak
                </button>
                <Toggle checked={on} onChange={() => toggleSubject(s)} label={`Include ${s}`} />
              </div>
            );
          })}
        </div>
      </div>

      {!onboarded && (
        <div className="pt-6 border-t border-white/10 flex flex-wrap items-center gap-3">
          <p className="text-[11.5px] text-slate-500 flex-1 min-w-[200px]">
            You have not been through the planner setup yet. It fills the timetable and explains how
            free time becomes study time.
          </p>
          <button
            onClick={() => setOnboarded(false)}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 text-xs font-medium
                       border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors"
          >
            Open the setup guide
          </button>
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------- appearance */

function AppearanceSection() {
  const theme = useUIStore((s) => s.theme);
  const toggleTheme = useUIStore((s) => s.toggleTheme);
  const density = useSettingsStore((s) => s.listDensity);
  const setDensity = useSettingsStore((s) => s.setDensity);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 py-1">
        <Moon className="h-4 w-4 text-slate-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-200">
            {theme === 'dark' ? 'Dark theme' : 'Light theme'}
          </p>
          <p className="text-[11px] text-slate-500">
            Deep Ocean by default. SilentBoy is always dark regardless.
          </p>
        </div>
        <Toggle checked={theme === 'dark'} onChange={toggleTheme} label="Dark theme" />
      </div>

      <div className="pt-5 border-t border-white/10">
        <p className="text-sm font-semibold text-slate-200 mb-1">List density</p>
        <p className="text-[11.5px] text-slate-500 mb-2.5">
          Compact fits more of a busy week on screen without shrinking the text.
        </p>
        <div className="flex gap-2">
          {(['comfortable', 'compact'] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDensity(d)}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium border capitalize transition-colors',
                density === d
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                  : 'border-white/10 bg-white/[0.02] text-slate-400 hover:text-slate-200'
              )}
            >
              {d}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------- notifications */

function NotificationsSection({
  onSectionChange,
}: {
  onSectionChange: (s: SectionId) => void;
}) {
  const [permission, setPermission] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [busy, setBusy] = useState(false);
  const reminders = usePlannerStore((s) => s.reminders);

  useEffect(() => {
    void (async () => {
      try {
        const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
        setPermission((await isPermissionGranted()) ? 'granted' : 'denied');
        void requestPermission;
      } catch {
        setPermission('unknown');
      }
    })();
  }, []);

  const ask = async () => {
    setBusy(true);
    try {
      const { requestPermission } = await import('@tauri-apps/plugin-notification');
      const r = await requestPermission();
      setPermission(r === 'granted' ? 'granted' : 'denied');
      if (r === 'granted') {
        await notify(
          'Desktop alerts on',
          'You will get a nudge for tasks and study reminders.'
        );
      }
    } catch (e) {
      setPermission('denied');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 py-1">
        <Bell className="h-4 w-4 text-slate-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-200">Desktop alerts</p>
          <p className="text-[11px] text-slate-500">
            {permission === 'granted'
              ? 'On. Scheduled tasks and study reminders can reach you outside the app.'
              : permission === 'denied'
                ? 'Blocked by the system. Turn notifications on for TheToDo in Windows Settings, then try again.'
                : 'Not set up yet.'}
          </p>
        </div>
        {permission === 'granted' ? (
          <span className="chip ring-1 bg-emerald-500/14 text-emerald-200 ring-emerald-500/25">on</span>
        ) : (
          <button
            onClick={ask}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 text-xs font-medium
                       border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors disabled:opacity-40"
          >
            {busy ? 'Asking…' : 'Enable'}
          </button>
        )}
      </div>

      <div className="pt-5 border-t border-white/10">
        <div className="flex items-center justify-between mb-1">
          <p className="text-sm font-semibold text-slate-200">Study reminders</p>
          <span className="text-[11px] text-slate-500">
            {reminders.length} set · on the Planner
          </span>
        </div>
        <p className="text-[11.5px] text-slate-500 mb-3 leading-relaxed">
          A daily nudge per subject at a time you choose. They are set on the Planner screen, because
          that is where the rest of your week lives.
        </p>
        <button
          onClick={() => onSectionChange('study')}
          className="px-3 py-1.5 rounded-lg bg-white/5 text-slate-300 text-xs font-medium
                     border border-white/10 hover:bg-white/10 transition-colors"
        >
          Open Planner settings
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- data */

function DataSection({ onRefresh }: { onRefresh: () => void }) {
  const autoBackup = useSettingsStore((s) => s.isAutoBackupEnabled);
  const setAutoBackup = useSettingsStore((s) => s.setAutoBackup);
  const backupPath = useSettingsStore((s) => s.autoBackupPath);
  const setBackupPath = useSettingsStore((s) => s.setAutoBackupPath);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [schedulePath, setSchedulePath] = useState('');

  useEffect(() => {
    void engineSchedulePath()
      .then(setSchedulePath)
      .catch(() => setSchedulePath(''));
  }, []);

  /** Pick the file the automatic backup writes into. */
  const chooseAutoBackupPath = async () => {
    try {
      const dialog = await import('@tauri-apps/plugin-dialog');
      const chosen = await dialog.save({
        title: 'Where should the automatic backup be written?',
        defaultPath: 'thetodo-autosave.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (chosen) setBackupPath(chosen);
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    }
  };

  const exportNow = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { exportBackup } = await import('@/lib/backup');
      const r = await exportBackup();
      setMsg({ tone: 'ok', text: r });
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { pickAndRestore } = await import('@/lib/backup');
      const r = await pickAndRestore();
      if (!r) return; // cancelled — say nothing
      setMsg({
        tone: r.engineNote && !/restored\.$/.test(r.engineNote) ? 'bad' : 'ok',
        text: `Restored ${r.stores} section${r.stores === 1 ? '' : 's'}. ${
          r.engineNote || 'Reload and the app reloads.'
        }`,
      });
      onRefresh();
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-[11.5px] text-slate-500 leading-relaxed">
        Everything lives on this machine, in your browser storage and in the data folder below. No
        account, no server. Export a backup before anything risky.
      </p>

      <div className="grid sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
          <p className="text-sm font-semibold text-slate-200">Export backup</p>
          <p className="text-[11px] text-slate-500 mt-0.5 mb-3 leading-relaxed">
            Tasks, notes, diary, timetable and study history as one JSON file.
          </p>
          <button
            onClick={exportNow}
            disabled={busy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-200
                       text-xs font-semibold border border-cyan-500/35 hover:bg-cyan-500/30
                       transition-colors disabled:opacity-40"
          >
            <Database className="h-3.5 w-3.5" /> {busy ? 'Working…' : 'Export'}
          </button>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
          <p className="text-sm font-semibold text-slate-200">Restore</p>
          <p className="text-[11px] text-slate-500 mt-0.5 mb-3 leading-relaxed">
            Load a previous backup. This replaces what is here now.
          </p>
          <button
            onClick={restore}
            disabled={busy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 text-slate-200
                       text-xs font-semibold border border-white/15 hover:bg-white/10
                       transition-colors disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Select file
          </button>
        </div>
      </div>

      {msg && (
        <p
          className={cn(
            'text-[11px] px-2.5 py-1.5 rounded-lg border',
            msg.tone === 'ok'
              ? 'bg-emerald-500/10 text-emerald-200 border-emerald-500/20'
              : 'bg-rose-500/10 text-rose-200 border-rose-500/20'
          )}
        >
          {msg.text}
        </p>
      )}

      <div className="pt-5 border-t border-white/10 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-200">Auto-backup on exit</p>
            <p className="text-[11px] text-slate-500">
              Write a backup every time the app closes, so you never have to remember.
            </p>
          </div>
          <Toggle checked={autoBackup} onChange={setAutoBackup} label="Auto-backup on exit" />
        </div>

        {autoBackup && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={backupPath ?? ''}
                onChange={(e) => setBackupPath(e.target.value)}
                aria-label="Automatic backup file"
                placeholder="Choose a file for the automatic backup…"
                className="flex-1 min-w-[220px] bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5
                           text-[11px] font-mono text-slate-300 placeholder:text-slate-500 outline-none focus:border-cyan-500/50"
              />
              <button
                onClick={chooseAutoBackupPath}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 text-slate-200 text-xs font-semibold
                           border border-white/15 hover:bg-white/10 transition-colors"
              >
                Choose…
              </button>
            </div>
            {/* A switch that is on with no file chosen is a control that looks like it
                works and does nothing, so it says so. */}
            {!backupPath && (
              <p className="text-[10.5px] text-amber-300/90">
                No file chosen yet — nothing is being written.
              </p>
            )}
          </div>
        )}

        {schedulePath && (
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3.5">
            <p className="text-[11px] text-slate-400">Reading engine data folder</p>
            <p className="text-[10.5px] text-slate-600 font-mono break-all mt-1">{schedulePath}</p>
            <p className="text-[10.5px] text-slate-600 mt-1.5 leading-relaxed">
              Your messages, the database, the Telegram session and the schedule export all sit in
              that one folder. Copy it and you have copied everything the engine knows.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- about */

function AboutSection({ refreshKey }: { refreshKey: number }) {
  const [state, setState] = useState<EngineState | null>(null);
  const [alive, setAlive] = useState<boolean | null>(null);

  /**
   * One probe, on mount, and again when something has genuinely changed.
   *
   * This used to depend on `alive`, so every result changed the callback, which
   * re-ran the effect, which probed again — a poll wearing a disguise. Nothing
   * re-checks now unless something has actually been told to.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const up = await engineAlive();
      if (cancelled) return;
      setAlive(up);
      if (!up) {
        setState(null);
        return;
      }
      try {
        const s = await engine.state();
        if (!cancelled) setState(s);
      } catch {
        if (!cancelled) setState(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-slate-100">TheToDo</p>
        <p className="text-[12px] text-slate-400 mt-1 leading-relaxed">
          A study planner that reads your tuition channels for you, so a week of tuition arrives as a
          calendar, a task list and a study plan instead of thirty messages a day.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-2.5">
        <Fact label="App" value="2.1.0 · React 19 · Tauri v2" />
        <Fact label="Store" value="On this machine, in the browser store" />
        <Fact
          label="Reading engine"
          value={
            alive === null
              ? 'checking…'
              : alive
                ? `running · ${state?.mode ?? 'unknown mode'}`
                : 'not running — it starts with the app'
          }
        />
        <Fact
          label="AI"
          value={
            state?.readingWindow
              ? `${state.settings?.model ?? 'no model chosen'} · reads the last ${state.readingWindow.days} days`
              : (state?.settings?.model ?? 'no model chosen yet')
          }
        />
      </div>

      <p className="text-[11px] text-slate-600 leading-relaxed pt-2">
        The reading engine is part of this project, not a separate program: it starts with the app,
        serves a local API, and writes one file the app reads. Your messages live in the project's
        own <code className="text-slate-500">data</code> folder, so the project and everything it has
        read can be copied, moved or backed up as one thing.
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5">
      <p className="text-[10px] uppercase tracking-wider text-slate-600">{label}</p>
      <p className="text-[12px] text-slate-300 mt-0.5 font-mono break-all">{value}</p>
    </div>
  );
}
