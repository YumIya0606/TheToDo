import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { engineAlive, engineBundlePath, engineDataDir, launchEngine } from './engine';

/**
 * Starting the reading engine when the app opens.
 *
 * Until this existed, every launch began with a panel saying "not running" and a
 * button to press. It is now started for you, in the background, once — nothing
 * waits on it, so the app is usable immediately and the engine-backed panels fill
 * in when it answers.
 *
 * The state lives outside React on purpose. `App` owns starting it, because it is
 * the only component mounted on every screen; the panels need to *show* what
 * happened and offer a retry, from two levels down and two separate screens. That
 * is a module with subscribers rather than a prop drilled through both, and it is
 * the same shape as `today.ts` for the same reason.
 *
 * **It keeps the reason.** The first version caught whatever went wrong and turned
 * it into a state change, which is right for a student and useless for a fault:
 * the reason never left the component. So a launch that never even happened looked
 * exactly like one that was still starting, and the panel said "starting"
 * indefinitely without admitting it had given up.
 */

export type EngineBootState = 'idle' | 'starting' | 'ready' | 'failed';

export interface EngineBoot {
  state: EngineBootState;
  /** What went wrong, in words, when it did. */
  reason: string | null;
}

let state: EngineBoot = { state: 'idle', reason: null };
/** Guards against React's double effect, and against two launches racing. */
let inFlight = false;
const listeners = new Set<() => void>();

function set(next: EngineBoot): void {
  state = next;
  for (const l of listeners) l();
}

function snapshot(): EngineBoot {
  return state;
}

export function useEngineBoot(): EngineBoot {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    snapshot,
    snapshot
  );
}

async function start(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  set({ state: 'starting', reason: null });

  try {
    // Already up: a second window, or a previous launch still closing.
    if (await engineAlive()) {
      set({ state: 'ready', reason: null });
      return;
    }

    const [bundle, dir] = await Promise.all([engineBundlePath(), engineDataDir()]);
    await launchEngine(bundle, dir);
    set({ state: 'ready', reason: null });
  } catch (e) {
    // Reported rather than swallowed. This is the difference between "the engine is
    // slow to start" and "the app cannot find the engine", and only one of those
    // is worth waiting for.
    const reason = e instanceof Error ? e.message : String(e);
    console.warn('[theTodo] the reading engine did not start:', reason);
    set({ state: 'failed', reason });
  } finally {
    inFlight = false;
  }
}

/**
 * Called once by `App`. A ref guard is not enough here, because React runs effects
 * twice in development and two launches would spawn two engines fighting over one
 * port — the module-level `inFlight` is what actually prevents that.
 */
export function useEngineAutostart(): void {
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, []);
}

/** The button on the panel. An explicit request, so it is always allowed through. */
export function useEngineRetry(): () => void {
  return useCallback(() => {
    void start();
  }, []);
}
