import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The focus-mode water, guarded.
 *
 * Every one of these is a way that animation quietly becomes expensive again, and
 * none of them is visible: a typecheck passes, the app still looks identical, and
 * the only symptom is a GPU process sitting at 6% forever.
 *
 * The numbers quoted in the component were measured by `tools/bench-water.cjs`,
 * which samples real CPU from Windows rather than timing anything inside the page.
 */

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const shader = read('src/components/common/FocusWaterShader.tsx');

describe('the focus-mode water earns its frame rate', () => {
  /**
   * The original drew a frame on every animation callback — roughly sixty a second
   * — for waves that move at under three radians a second. Nothing about the
   * picture needs that, and it is what held the GPU process busy.
   */
  it('does not draw on every frame', () => {
    expect(shader).toMatch(/const budget = /);
    expect(shader).toMatch(/now - lastDrawn < budget/);
  });

  it('has a measured frame budget rather than a guess', () => {
    // Idle is the steady state, and it is the one that runs for hours.
    const m = shader.match(/const IDLE_FRAME_MS = (\d+);/);
    expect(m, 'IDLE_FRAME_MS is not declared').not.toBeNull();
    const idleMs = Number(m![1]);
    // 83ms is twelve frames a second, which is what was measured.
    expect(idleMs).toBeGreaterThanOrEqual(80);
    // And the fast rate is only ever used while the level is moving.
    expect(shader).toMatch(/ACTIVE_FRAME_MS/);
    expect(idleMs).toBeGreaterThan(20);
  });

  /**
   * Rendering into a quarter of the pixels was worth four times less CPU at the
   * same frame rate, and the content is a soft gradient under slow noise, so the
   * difference is not visible.
   */
  it('renders at a quarter of the pixels it is displayed at', () => {
    const m = shader.match(/const RENDER_SIZE = (\d+);/);
    expect(m, 'RENDER_SIZE is not declared').not.toBeNull();
    expect(Number(m![1])).toBeLessThanOrEqual(128);
    // And it is displayed larger, so the browser does the scaling.
    expect(shader).toMatch(/w-64 h-64/);
  });

  /**
   * A hidden window that keeps submitting frames is the clearest waste there is,
   * and for a floating always-on-top overlay the hidden state is common.
   */
  it('stops drawing when it cannot be seen', () => {
    expect(shader).toMatch(/document\.visibilityState === 'hidden'/);
    expect(shader).toMatch(/IntersectionObserver/);
    expect(shader).toMatch(/isIntersecting/);
  });

  /**
   * Someone who has asked the operating system for less motion should get a still
   * frame rather than an animation they cannot easily refuse.
   */
  it('honours a request for less motion', () => {
    expect(shader).toMatch(/prefers-reduced-motion/);
    expect(shader).toMatch(/if \(prefersStill\) running = false/);
  });

  /**
   * Tidy, and deliberately not claimed as a saving — the measurement found no
   * difference. Pinning it stops the objects being leaked by accident, and the
   * comment keeps the next person from repeating my mistake of assuming it saved
   * memory.
   */
  it('releases the graphics objects on the way out', () => {
    expect(shader).toMatch(/deleteShader/);
    expect(shader).toMatch(/deleteProgram/);
    expect(shader).toMatch(/deleteBuffer/);
    expect(shader).toMatch(/loseContext/);
    expect(shader).toMatch(/observer\?\.disconnect\(\)/);
  });

  it('does not claim a memory saving it did not measure', () => {
    // A comment that says this fixed a leak would send the next person looking for
    // a leak that is not there.
    expect(shader).not.toMatch(/50 ?MB|reclaimed promptly|sat at \d+ ?MB/i);
  });
});

describe('nothing else animates in the background', () => {
  /**
   * Every animation loop must have a budget, and must stop when hidden.
   *
   * `requestAnimationFrame` on its own is not a problem: scheduling one callback to
   * focus a text field costs nothing. A *loop* is recognisable because it
   * reschedules itself — the same named function passed back in. The first version
   * of this test flagged any file containing the call at all, and immediately
   * produced a false positive on exactly that one-shot case.
   *
   * And the requirement is not "no loops". A drain animation and the water surface
   * both want to be smooth; what they must not both be is free-running and
   * invisible-then-continuing.
   */
  it('every animation loop has a frame budget and stops when hidden', () => {
    const loops: Array<{ where: string; text: string }> = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules') walk(full);
          continue;
        }
        if (!/\.tsx?$/.test(entry.name)) continue;
        const text = fs.readFileSync(full, 'utf8');
        for (const m of text.matchAll(/requestAnimationFrame\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) {
          const fn = m[1];
          const declared =
            new RegExp(`(?:function\\s+${fn}\\b|(?:const|let|var)\\s+${fn}\\s*=)`).test(text);
          if (declared) loops.push({ where: `${path.relative(ROOT, full)} -> ${fn}()`, text });
        }
      }
    };
    walk(path.join(ROOT, 'src'));

    expect(loops.length, 'no animation loops were found — is the matcher still working?').toBeGreaterThan(0);

    /**
     * Two properties, and how each loop achieves them is left to it:
     *
     * - it stops doing work when the window is hidden, and
     * - it has a way to stop at all.
     *
     * The second is checked loosely on purpose. One loop spends a fixed time
     * budget per frame; the other returns instead of rescheduling once it has
     * settled. Requiring a particular spelling would have failed the second one
     * for doing the right thing differently, which is how a check gets switched
     * off.
     */
    const noVisibility = loops.filter((l) => !/visibilityState|IntersectionObserver/.test(l.text));
    expect(
      noVisibility,
      `these loops keep working when the window is hidden:\n  ${noVisibility.map((b) => b.where).join('\n  ')}`
    ).toEqual([]);

    const noWayOut = loops.filter((l) => !/return;/.test(l.text) && !/budget/i.test(l.text));
    expect(
      noWayOut,
      `these loops have no way to stop:\n  ${noWayOut.map((b) => b.where).join('\n  ')}`
    ).toEqual([]);
  });
});