import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { appToday, clearEngineToday, setEngineToday } from '@/lib/today';

/**
 * One day, one answer.
 *
 * The app used to decide "today" from the machine's clock in three separate places,
 * while the reading engine decided it in Colombo time — the timezone the tuition
 * calendar is actually in. They agreed only because this machine happened to be set
 * to Sri Lanka time, which is a coincidence rather than a guarantee: a new machine,
 * or a trip, would put classes on the wrong day and measure the daily goal against
 * the wrong free time, with nothing on screen to say so.
 *
 * The engine's answer therefore wins, and these tests pin both halves: that it is
 * used, and that the three local duplicates are gone.
 */

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe("the app's idea of today", () => {
  it('is the engine\'s answer once it has one', () => {
    clearEngineToday();
    const local = appToday();
    // A day well away from either, so a coincidence cannot make this pass.
    setEngineToday('2099-12-31');
    expect(appToday()).toBe('2099-12-31');
    setEngineToday('2099-12-30');
    // A date in the past is ignored: a stale reply arriving late must not move the
    // app backwards a day.
    expect(appToday()).toBe('2099-12-31');
    // A malformed or absent value changes nothing, rather than clearing a good
    // answer because one reply was bad.
    setEngineToday(null);
    expect(appToday()).toBe('2099-12-31');
    setEngineToday('nonsense');
    expect(appToday()).toBe('2099-12-31');
    clearEngineToday();
    expect(appToday()).toBe(local);
  });

  it('ignores a malformed date rather than storing it', () => {
    clearEngineToday();
    setEngineToday('not-a-date');
    expect(appToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('is YYYY-MM-DD whatever the source', () => {
    clearEngineToday();
    expect(appToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    setEngineToday('2026-03-07');
    expect(appToday()).toBe('2026-03-07');
    clearEngineToday();
  });

  /**
   * The structural half. Three functions reading the machine's clock is how the
   * disagreement happened in the first place, so there must be exactly one answer.
   *
   * The pattern looked for is `new Date()` with no argument being formatted into a
   * key — asking the machine what day it is. Formatting a date the caller passed in
   * is a different job and is left alone.
   */
  it('is defined once, and the three old copies defer to it', () => {
    const asksTheClock = /new Date\(\)\s*\)?\s*(?:\.|[;\n])[\s\S]{0,140}?getFullYear\(\)/;
    for (const file of [
      'src/stores/focusStore.ts',
      'src/stores/plannerStore.ts',
      'src/lib/classRadar.ts',
    ]) {
      expect(
        asksTheClock.test(read(file)),
        `${file} still asks the machine clock what day it is`
      ).toBe(false);
    }
    expect(read('src/stores/focusStore.ts')).toContain('appToday()');
    expect(read('src/stores/plannerStore.ts')).toContain('appToday()');
    expect(read('src/lib/classRadar.ts')).toContain('appToday()');
    // And the definition itself is the only place that may read the local clock.
    expect(read('src/lib/today.ts')).toContain('getFullYear');
  });

  it('is taken from the engine wherever the app asks it what time it is', () => {
    expect(read('src/lib/engine.ts')).toContain('setEngineToday');
  });
});
