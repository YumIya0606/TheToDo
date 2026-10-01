import { useSyncExternalStore } from 'react';

/**
 * Which day it is, as far as the app is concerned.
 *
 * This looks like a one-liner and is not. The reading engine decides what "today"
 * means in **Colombo** time, because that is where the tuition calendar is: a class
 * announced at 8am there is tomorrow morning to a machine set anywhere else. The app
 * was deciding it from the machine's own clock instead, so the two could disagree by
 * a day — and when they do, the planner shows the wrong class on the wrong day and
 * the daily goal is measured against the wrong day's free time.
 *
 * They agree today only because this machine happens to be set to Sri Lanka time.
 * That is a coincidence, not a guarantee, and a new machine or a trip abroad would
 * break it silently.
 *
 * So the engine's answer wins, and the local clock is the fallback for the moments it
 * is not running — which is when there is no reading to disagree about anyway.
 */

type Listener = () => void;

/** YYYY-MM-DD in Colombo, as last reported by the engine. */
let engineToday: string | null = null;
/** What the local clock says, used until the engine answers for the first time. */
let localToday: string | null = null;
const listeners = new Set<Listener>();

function localKey(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function current(): string {
  return engineToday ?? localKey();
}

function emit(): void {
  for (const l of listeners) l();
}

/**
 * Tell the app what day it is according to the engine.
 *
 * Called with the engine's `now.date` whenever it is seen. An older date than the one
 * already known is ignored: a stale reply arriving late must not move the app
 * backwards a day.
 */
export function setEngineToday(date: string | null | undefined): void {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  if (localToday === null) {
    // The local clock is read once per day, not on every render.
    localToday = localKey();
  }
  if (engineToday === date) return;
  if (engineToday && date < engineToday) return;
  engineToday = date;
  emit();
}

/** Forget the engine's answer, so the app falls back to the local clock again. */
export function clearEngineToday(): void {
  if (engineToday === null) return;
  engineToday = null;
  emit();
}

/**
 * Today, as YYYY-MM-DD.
 *
 * A plain read rather than a hook, because it is used inside calculations as well as
 * in render — and the calculations are the reason the engine's answer matters.
 */
export function appToday(): string {
  return current();
}

/** Subscribes a component so it re-renders when the day changes under it. */
export function useAppToday(): string {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    current,
    current
  );
}
