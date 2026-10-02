import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The focus-mode water, guarded.
 *
 * It was a WebGL shader, and making that cheaper was measured at 6.2 s of CPU per
 * second with every way down making it look worse. So it was replaced with CSS,
 * and these pin the three things that make the replacement worth having — and the
 * two mistakes that were made while building it, because both looked fine and
 * neither was.
 *
 * The measurements behind the numbers quoted in the component come from
 * `tools/bench-water.cjs` and `tools/bench-water-css.cjs`, which sample real CPU
 * from Windows rather than timing anything inside the page.
 */

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * Comments are stripped.
 *
 * The component explains at length why it is not a shader, and a check that
 * matched its own explanation would fail forever.
 */
const water = read('src/components/common/WaterFill.tsx').replace(
  /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
  ''
);

describe('the water is drawn, not simulated', () => {
  /**
   * A fragment shader invents new pixels, so it has to run again for every frame
   * and its cost is per-pixel by definition. The whole reason this is CSS now is
   * that `transform` is handed to the compositor instead.
   */
  it('is CSS rather than a shader', () => {
    expect(water).not.toMatch(/getContext|webgl|gl\.|Shader/);
  });

  /**
   * Animating anything other than `transform` and `opacity` forces the main
   * thread into the work — `top`, `left`, `height` and `filter` all trigger layout
   * or paint per frame. So the rule is not "animate a lot" but "animate only what
   * the compositor owns".
   *
   * `from` and `to` are keyframe *selectors*, not properties, so they are not
   * candidates; the first version counted them as animated properties and failed
   * on its own syntax.
   */
  it('animates only properties the compositor owns', () => {
    const keyframes = water.slice(water.indexOf('const KEYFRAMES'));
    // Properties sit inside the braces, on the same line as the selector:
    // `from { transform: translate3d(0, 0, 0); }`. Matching on the opening brace
    // is what tells a property apart from a `from`/`to` selector.
    const properties = [...keyframes.matchAll(/\{\s*([a-z-]+)\s*:/g)].map((m) => m[1]);
    expect(properties.length).toBeGreaterThan(0);
    const notFree = properties.filter((p) => p !== 'transform' && p !== 'opacity');
    expect(notFree, `these are painted on the main thread: ${notFree.join(', ')}`).toEqual([]);
  });

  it('tells the compositor which elements will move', () => {
    // The tell for a compositor-driven animation, and it belongs only on the
    // elements that actually move — a hint on a static element costs memory.
    const hints = water.match(/will-change-transform/g) ?? [];
    expect(hints.length).toBeGreaterThan(0);
    const moving = (water.match(/animation: 'water-(travel|drift)/g) ?? []).length;
    expect(hints.length).toBeGreaterThanOrEqual(moving);
    expect(water).not.toMatch(/will-change: 'all'/);
  });

  /**
   * The one thing React is allowed to change is the level, and it changes once an
   * hour — not sixty times a second.
   */
  it('changes only the water level from React', () => {
    expect(water).toMatch(/height:\s*`\$\{level\}%`/);
    expect(water).toMatch(/transition: 'height/);
  });

  /**
   * Two mistakes, both of which rendered something and neither of which looked
   * right.
   *
   * The surface was first a translucent tint with `mix-blend-mode: screen` over
   * the water, which screened a light colour over already-bright water and so
   * added nothing — the waterline stayed perfectly flat and the whole effect was a
   * pie chart. It is now filled with the water gradient *inside* the SVG, so the
   * wave's silhouette is the waterline. That is why the gradient lives there.
   */
  it('fills the wave with the water gradient rather than screening a tint over it', () => {
    expect(water).toMatch(/linearGradient/);
    expect(water).not.toMatch(/mixBlendMode/);
    // The path is filled from the gradient, not from a flat colour.
    expect(water).toMatch(/fill='url\(#g\)'/);
  });

  /**
   * Two waves at different periods, so the surface never visibly repeats. A single
   * tile repeats within about half a minute, which is long enough to notice during
   * an hour-long session.
   */
  it('uses two waves so the surface does not visibly repeat', () => {
    const waves = water.match(/const SURFACE_\w+ = wave\(/g) ?? [];
    expect(waves.length).toBeGreaterThanOrEqual(2);
    expect(water).toMatch(/linear infinite/);
    expect(water).toMatch(/linear infinite reverse/);
  });

  /**
   * A full circle has no air above the water, so there is no interface to draw —
   * and a wave at the top of a full circle reads as a seam.
   */
  it('does not draw a surface on a circle that is full', () => {
    expect(water).toMatch(/hasSurface = level > [\d.]+ && level < \d+/);
  });

  /**
   * The component fills its parent by default, and carries no size of its own.
   *
   * Both halves of this went wrong at least once. It began with `h-full w-full`
   * and let a caller override that with its own size classes, which collided on
   * the same property and left it 192 pixels wide and zero tall. Then it carried no
   * size at all, and inside the focus overlay — where the wrapper's height comes
   * from a class rather than from a layout it can see — it collapsed to nothing and
   * the circle vanished from focus mode entirely.
   */
  it('fills its parent rather than carrying its own size', () => {
    expect(water).toMatch(/cn\('relative h-full w-full overflow-hidden rounded-full'/);
    // And the one caller that does pass a size does it on a parent, not on this.
    expect(read('src/App.tsx')).toMatch(/<WaterFill progressPct=\{[^}]+\} \/>/);
  });
});

describe('nothing expensive is left behind', () => {
  it('the shader is gone', () => {
    expect(fs.existsSync(path.join(ROOT, 'src/components/common/FocusWaterShader.tsx'))).toBe(
      false
    );
    expect(read('src/App.tsx')).not.toContain('FocusWaterShader');
  });

  /**
   * The two loops that remain must both stop when the window is hidden. A hidden
   * animation that keeps submitting work is the clearest waste there is, and the
   * focus-mode water is a full-screen thing people minimise.
   */
  it('every animation loop stops when the window is hidden', () => {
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
    expect(loops.length, 'no loops found — is the matcher still working?').toBeGreaterThan(0);
    const bad = loops.filter((l) => !/visibilityState|IntersectionObserver/.test(l.text));
    expect(
      bad,
      `these keep working when the window is hidden:\n  ${bad.map((b) => b.where).join('\n  ')}`
    ).toEqual([]);
  });

  /**
   * The water is judged by looking at it, and the app only ever shows one level at
   * a time — so there has to be a way to see them all.
   */
  it('the water can be seen at every level at once', () => {
    expect(fs.existsSync(path.join(ROOT, 'water-preview.html'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'src/water-preview.tsx'))).toBe(true);
    expect(water).not.toMatch(/canvas/i);
  });
});