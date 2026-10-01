import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Save, Trash2, LogIn, LogOut, UserCheck } from 'lucide-react';
import { engine, saveTelegramCredentials, telegramCredentials } from '@/lib/engine';
import { cn } from '@/lib/utils';

interface CredInfo {
  configured: boolean;
  source: string;
  apiId: string;
  apiHash: string;
  file: string;
}

const SOURCE_LABEL: Record<string, string> = {
  environment: 'the environment',
  'settings file': 'this app',
  database: 'an older save',
  none: 'nowhere yet',
};

/**
 * Telegram API credentials and the signed-in account.
 *
 * Three of the six channels publish no public web preview, so reading them — and
 * downloading the papers teachers attach — needs an api_id and api_hash. Getting
 * them is a one-time job at my.telegram.org; any app name works.
 *
 * The credentials are written to one file in the one data folder, which is the
 * same file the engine reads. They used to be written somewhere the engine never
 * looked, so saving them here appeared to do nothing.
 */
export function TelegramCredentials({ onChanged }: { onChanged: () => void }) {
  const [info, setInfo] = useState<CredInfo | null>(null);
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInfo(JSON.parse(await telegramCredentials()) as CredInfo);
    } catch {
      setInfo(null);
    }
    try {
      const me = (await engine.telegramMe()) as { username?: string; firstName?: string } | null;
      setWho(me?.username ? `@${me.username}` : (me?.firstName ?? null));
    } catch {
      setWho(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const note = await saveTelegramCredentials(apiId, apiHash);
      setMsg({ tone: 'ok', text: note });
      setApiId('');
      setApiHash('');
      await load();
      onChanged();
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const note = await saveTelegramCredentials('', '');
      setMsg({ tone: 'ok', text: note });
      await load();
      onChanged();
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await engine.logout();
      setWho(null);
      setMsg({ tone: 'ok', text: 'Signed out. The public channels keep being read.' });
      onChanged();
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <p className="text-[11.5px] text-slate-500 leading-relaxed">
        Needed for the three channels with no public web preview, and for downloading the papers your
        teachers attach. Get them once from{' '}
        <span className="text-cyan-300">my.telegram.org → API development tools</span> — any app name
        works.
      </p>

      {/* Account state */}
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          className={cn(
            'chip ring-1',
            who
              ? 'bg-emerald-500/14 text-emerald-200 ring-emerald-500/25'
              : 'bg-slate-500/14 text-slate-300 ring-slate-500/25'
          )}
        >
          <UserCheck className="h-3 w-3" />
          {who ? `signed in as ${who}` : 'not signed in — public channels only'}
        </span>
        {who && (
          <button
            onClick={logout}
            disabled={busy}
            className="flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-medium border
                       border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 transition-colors
                       disabled:opacity-40"
          >
            <LogOut className="h-3 w-3" /> Sign out
          </button>
        )}
        {!who && info?.configured && (
          <span className="text-[10.5px] text-slate-500">
            Start the engine, then use the Sign-in button on the Channels tab.
          </span>
        )}
      </div>

      {/* Credential state */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <span
            className={cn(
              'chip ring-1',
              info?.configured
                ? 'bg-emerald-500/14 text-emerald-200 ring-emerald-500/25'
                : 'bg-amber-500/14 text-amber-200 ring-amber-500/25'
            )}
          >
            API credentials {info?.configured ? 'set' : 'not set'}
          </span>
          <p className="text-[10.5px] text-slate-500 mt-1">
            {info?.configured ? (
              <>
                from {SOURCE_LABEL[info.source] ?? info.source} · api_id{' '}
                <span className="font-mono text-slate-400">{info.apiId}</span> · api_hash{' '}
                <span className="font-mono text-slate-400">{info.apiHash}</span>
              </>
            ) : (
              'Without these, three of your six channels cannot be read at all.'
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="field font-mono !text-[12px] !w-[150px]"
          placeholder="api_id"
          value={apiId}
          onChange={(e) => setApiId(e.target.value)}
          aria-label="Telegram api_id"
        />
        <input
          className="field font-mono !text-[12px] flex-1 min-w-[220px]"
          placeholder="api_hash"
          value={apiHash}
          onChange={(e) => setApiHash(e.target.value)}
          aria-label="Telegram api_hash"
        />
        <button
          onClick={save}
          disabled={busy || (apiId.trim().length < 3 && apiHash.trim().length < 10)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300
                     text-xs font-medium border border-cyan-500/30 hover:bg-cyan-500/25
                     transition-colors disabled:opacity-40"
        >
          <Save className="h-3.5 w-3.5" /> {busy ? 'Saving…' : 'Save'}
        </button>
        {info?.configured && (
          <button
            onClick={clear}
            disabled={busy}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-rose-300 text-xs
                       font-medium border border-rose-500/25 hover:bg-rose-500/10 transition-colors
                       disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        )}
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

      <p className="text-[11px] text-slate-600 leading-relaxed flex items-start gap-1.5">
        <KeyRound className="h-3 w-3 shrink-0 mt-0.5" />
        <span>
          Saved to <code className="text-slate-400">{info?.file ?? 'the data folder'}</code> — the
          same folder the messages and the Telegram session are in, so there is only ever one copy.
          Setting <code className="text-slate-400">TG_API_ID</code> and{' '}
          <code className="text-slate-400">TG_API_HASH</code> in the environment overrides it.
        </span>
      </p>
    </div>
  );
}

/** The staged sign-in flow: phone, then the code Telegram sends, then 2FA. */
export function TelegramSignIn({ onChanged }: { onChanged: () => void }) {
  const [stage, setStage] = useState<'idle' | 'phone' | 'code' | 'password'>('idle');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'ok', text: ok });
      onChanged();
    } catch (e) {
      setMsg({ tone: 'bad', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {stage === 'idle' && (
        <button
          onClick={() =>
            void run(async () => {
              const r = (await engine.login.start()) as { phoneRequired?: boolean; passwordRequired?: boolean };
              if (r?.passwordRequired) setStage('password');
              else setStage('phone');
            }, 'Code sent.')
          }
          disabled={busy}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300
                     text-xs font-medium border border-cyan-500/30 hover:bg-cyan-500/25
                     transition-colors disabled:opacity-40"
        >
          <LogIn className="h-3.5 w-3.5" /> Sign in to Telegram
        </button>
      )}

      {stage === 'phone' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="field font-mono !text-[12px] !w-[190px]"
            placeholder="+94 77…"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-label="Phone number"
          />
          <button
            onClick={() => void run(() => engine.loginCode(phone.trim(), ''), 'Accepted.')}
            disabled={busy || phone.trim().length < 6}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 text-xs font-medium
                       border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors disabled:opacity-40"
          >
            Send code
          </button>
        </div>
      )}

      {stage === 'code' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="field font-mono !text-[12px] !w-[140px]"
            placeholder="5-digit code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-label="Login code"
          />
          <button
            onClick={() => void run(() => engine.loginCode(phone.trim(), code.trim()), 'Signed in.')}
            disabled={busy || code.trim().length < 4}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 text-xs font-medium
                       border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors disabled:opacity-40"
          >
            Confirm
          </button>
        </div>
      )}

      {stage === 'password' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="password"
            className="field !text-[12px] flex-1 min-w-[200px]"
            placeholder="Two-step password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label="Two-step password"
          />
          <button
            onClick={() => void run(() => engine.loginPassword(password), 'Signed in.')}
            disabled={busy || !password}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 text-xs font-medium
                       border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors disabled:opacity-40"
          >
            Confirm
          </button>
        </div>
      )}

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
    </div>
  );
}
