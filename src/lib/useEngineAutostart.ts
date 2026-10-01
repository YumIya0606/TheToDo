import { useEffect, useRef, useState } from 'react';
import { engineAlive, engineBundlePath, engineDataDir, launchEngine } from './engine';

/**
 * Start the reading engine when the app opens.
 *
 * Until this existed, every single launch began with a Settings panel saying "The
 * reading engine is not running" and a button to press. That is the "the engine
 * bits take a few seconds" the student kept hitting: not a slow request, but a
 * process that had not been started yet, and a wait for it on every session.
 *
 * It is started in the background, once, and nothing waits on it — so the app is
 * usable immediately and the panels fill in when the engine answers. The first
 * screen that needs the engine is the Classes screen, and by the time anyone has
 * clicked to it the engine is normally already up.
 *
 * The single-flight guard matters: React mounts effects twice in development, and
 * two concurrent launches would spawn two engines fighting over one port.
 */
export type EngineBootState = 'starting' | 'ready' | 'unavailable';

export function useEngineAutostart(): EngineBootState {
  const [state, setState] = useState<EngineBootState>('starting');
  // A ref, not state: the guard must be set synchronously before any await, or a
  // second mount can slip past it.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;

    (async () => {
      try {
        // Already up — a second window, or a previous launch that is still closing.
        if (await engineAlive()) {
          if (!cancelled) setState('ready');
          return;
        }

        const [bundle, dir] = await Promise.all([engineBundlePath(), engineDataDir()]);
        if (cancelled) return;

        await launchEngine(bundle, dir);
        if (!cancelled) setState('ready');
      } catch {
        // Not fatal and not worth interrupting anyone over. The Settings panel
        // already explains how to start it by hand, and says why if it cannot.
        if (!cancelled) setState('unavailable');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
