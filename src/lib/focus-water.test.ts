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
   * hour — not sixty times a second. And it changes it with a transform, so the
   * water rising is the compositor's work: `height` would be a layout change on
   * every frame of the drain, which is the exact cost this replacement exists to
   * remove.
   */
  it('moves the level with a transform rather than a height', () => {
    expect(water).toMatch(/translateY\(\$\{\(100 - level\)/);
    expect(water).toMatch(/transition: 'transform/);
    expect(water).not.toMatch(/height: `\$\{level\}%`/);
  });

  /**
   * Two mistakes, both of which rendered something and neither of which looked
   * right.
   *
   * The surface was first a translucent tint with `mix-blend-mode: screen` over
   * the water, which screened a light colour over already-bright water and so
   * added nothing — the waterline stayed perfectly flat and the whole effect was a
   * pie chart. Then it became a CSS *background*, which needs a `background-size`
   * in both axes to match its element; guessing it squashed the crests into lumps
   * and let a bright band show past the edge of the circle.
   *
   * It is now the established shape, looked up rather than worked out: a real
   * inline `<svg>`, twice the width of the tube, sitting at `bottom: 100%` of the
   * water, translating by exactly half its own width.
   */
  it('uses real inline SVG elements rather than CSS backgrounds or blend modes', () => {
    expect(water).toMatch(/<svg/);
    expect(water).toMatch(/preserveAspectRatio="none"/);
    expect(water).not.toMatch(/mixBlendMode/);
    expect(water).not.toMatch(/data:image\/svg\+xml/);
  });

  /**
   * The loop is seamless for one specific reason, and it is easy to break by
   * nudging a number: the path covers exactly two whole periods across its
   * viewBox, and the layer translates by exactly half its own width. Get either
   * wrong and the surface jumps once per cycle, which is the most commonly
   * reported flaw in hand-rolled waves.
   */
  it('loops without a seam: an even number of curves, translated by half the width', () => {
    // The path is built in a loop rather than written out, so what can be checked
    // is that the loop closes on its own starting height: an even number of
    // curves means the last one lands back on the waterline.
    expect(water).toMatch(/const SEGMENTS = \d+;/);
    const seg = Number(water.match(/const SEGMENTS = (\d+);/)?.[1] ?? 0);
    // Eight curves is four whole periods across the viewBox.
    expect(seg % 2).toBe(0);
    expect(seg).toBeGreaterThanOrEqual(8);
    // The path is closed with a flat bottom, or the fill has no floor.
    expect(water).toMatch(/SEGMENTS \* SPAN\},\$\{WAVE_HEIGHT\} L0,\$\{WAVE_HEIGHT\} Z/);
    // And the viewBox spans exactly what the path draws, so the wave is not
    // squashed horizontally into a different shape than it was designed as.
    expect(water).toContain('viewBox={`0 0 ${SEGMENTS * SPAN} ${WAVE_HEIGHT}`}');
    // Half the layer's width, and the layer is twice the tube's width.
    expect(water).toMatch(/w-\[200%\]/);
    expect(water).toMatch(/translate3d\(-50%, 0, 0\)/);
  });

  /**
   * The wave has to be deep enough to read as a wave.
   *
   * At an amplitude of 5 in a 26-unit box rendered 20px tall, the crests moved
   * about four pixels — which looks like a straight line that happens to be
   * very slightly bent, and nobody would call that water.
   */
  it('has a wave deep enough to read as one', () => {
    const amplitudes = [...water.matchAll(/amplitude=\{(\d+)\}/g)].map((m) => Number(m[1]));
    expect(amplitudes.length).toBeGreaterThanOrEqual(2);
    // Comfortably inside the box, so a crest cannot clip against its own top.
    for (const a of amplitudes) {
      expect(a).toBeGreaterThanOrEqual(8);
      expect(a).toBeLessThanOrEqual(12);
    }
    // And the two differ, or the parallax reads as one flat shape.
    expect(new Set(amplitudes).size).toBeGreaterThan(1);
  });

  /**
   * The waves ride on the water rather than being placed near it, so the surface
   * cannot drift away from the level however high or low it goes.
   */
  it('puts the waves on the waterline itself', () => {
    expect(water).toMatch(/bottom: '100%'/);
  });

  /**
   * Two layers, different speeds and different geometry, so the surface never
   * visibly repeats and never lines up into a beat.
   */
  it('layers two waves at different speeds', () => {
    expect((water.match(/<WaveLayer/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(water).toMatch(/duration=\{9\}/);
    expect(water).toMatch(/duration=\{6\}/);
    expect(water).toMatch(/reverse/);
  });

  /**
   * The water was painted over the rim, which read as the water being outside the
   * circle — and was reported as exactly that, twice, by someone looking at it.
   *
   * It was not a clipping problem. The tube clipped correctly, and a geometry probe
   * confirmed the water was inside it. The cause was that `transform` promotes the
   * water to its own composited layer, and a composited layer paints *above*
   * ordinary content regardless of its position in the DOM — so the rim being later
   * in the markup made no difference at all.
   *
   * Two changes, and either alone would do: the water is inset by the rim's width
   * so it cannot reach it, and the rim is promoted with an explicit z-index above
   * it. Checked here so neither can be dropped.
   */
  it('keeps the water inside the rim and the rim above the water', () => {
    // The water is inset by the rim's width.
    expect(water).toMatch(/const RIM = \d+;/);
    expect(water).toMatch(/inset: RIM_PX/);
    expect(water).toMatch(/zIndex: 0/);
    // And the rim is promoted, with a z-index above it.
    expect(water).toMatch(/zIndex: 1/);
    expect(water).toMatch(/transform: 'translateZ\(0\)'/);
    // With a real border. `border-slate-800` only sets the colour; the style came
    // from a utility class that was removed with the move to inline styles, and a
    // border with a width and no style draws nothing at all.
    expect(water).toMatch(/borderStyle: 'solid'/);
    expect(water).toMatch(/borderWidth: RIM_PX/);
  });

  /**
   * The water must not clip its own surface.
   *
   * This was my own regression and it broke both things at once. The wave layers
   * sit at `bottom: 100%`, which is *above* the water's box, so an
   * `overflow: hidden` on the water clips the surface away entirely. What is left
   * is a sliver against the rim and a wave that does not move — which reads as
   * "the water escapes the circle" and "the waves are not waving", when it is one
   * line of CSS doing exactly the wrong thing.
   *
   * The tube is what clips everything. The water is inset by the rim's width
   * precisely so that, when nothing clips it, it cannot reach the rim either.
   */
  it('does not clip the surface it draws above the waterline', () => {
    const container = water.match(/className="absolute([^"]*)"/);
    expect(container, 'the water container is missing').toBeTruthy();
    expect(container![1]).not.toMatch(/overflow/);
    // And the surface really is drawn outside the water's box.
    expect(water).toMatch(/bottom: '100%'/);
    // With the tube clipping, so nothing escapes in the other direction.
    expect(water).toMatch(/'relative h-full w-full overflow-hidden rounded-full'/);
  });

/**
   * A full tube has no air above the water, so there is no interface to draw —
   * and a wave along the top of a full circle reads as a seam.
   */
  it('draws no surface on a tube that is empty or full', () => {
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
    expect(fs.existsSync(path.join(ROOT, 'tools/preview/water-preview.html'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'tools/preview/water-preview.tsx'))).toBe(true);
    expect(water).not.toMatch(/canvas/i);
  });
});
