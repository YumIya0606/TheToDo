import { cn } from '@/lib/utils';

/**
 * The focus-mode water, in plain CSS.
 *
 * The previous version was a WebGL shader. Making that shader cheaper was measured
 * at 6.2 s of CPU per second, and every way down made it look worse — fewer frames
 * made the movement steppy, and fewer pixels made it visibly blocky. So it was
 * replaced rather than tuned.
 *
 * The reason a shader can never be free: it invents new pixels, so it has to run
 * again for every frame and its cost is per-pixel by definition. **CSS moves things
 * without drawing them.** A `transform` or `opacity` change goes to the compositor
 * thread, where the main thread and the rasteriser are never involved. Three
 * elements that only translate is effectively free, at full resolution, and sharp.
 *
 * The parts, all of them compositor-driven:
 *
 * - **the tube** — the empty space above the water, a static gradient.
 * - **the body** — the water mass, deep at the bottom and luminous at the top.
 *   Its height is the only thing React ever changes, and that is once an hour.
 * - **the surface** — two wave strips straddling the waterline, translated
 *   sideways at different speeds and widths so the two never phase-lock, and
 *   blended with `screen` so they read as light catching a moving edge rather
 *   than as two images laid on top.
 * - **the crest** — a blurred highlight riding the top of the body.
 *
 * What it gives up is the Voronoi caustics, which at this size were never legible
 * anyway. What it gains is sharpness and a genuinely idle cost.
 */

/**
 * One sine, as a repeating tile, with the water gradient inside the SVG.
 *
 * The gradient has to live *in* the SVG rather than behind it. Two stacked
 * backgrounds cannot mask one another, so a separately-filled strip paints its
 * whole rectangle — including the air above the wave — and the result was a bright
 * horizontal bar with a wavy top rather than water meeting air. Filling the path
 * itself means the silhouette of the wave *is* the waterline, which is the whole
 * effect.
 *
 * Two of these at different periods give something that never visibly repeats,
 * which a single tile does within about half a minute — long enough to notice when
 * you are watching an hour-long session.
 */
const wave = (period: number, amp: number, opacity: number) => {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${period * 4}' height='24' viewBox='0 0 ${period * 4} 24' preserveAspectRatio='none'>` +
    `<defs><linearGradient id='g' x1='0' y1='1' x2='0' y2='0'>` +
    `<stop offset='0' stop-color='#1a9fc4' stop-opacity='${opacity}'/>` +
    `<stop offset='0.6' stop-color='#4fd4ec' stop-opacity='${opacity}'/>` +
    `<stop offset='1' stop-color='#7df0ff' stop-opacity='${opacity}'/>` +
    `</linearGradient></defs>` +
    `<path d='M0,12 C${period / 8},${12 - amp} ${(period * 3) / 8},${12 - amp} ${period / 2},12 ` +
    `C${(period * 5) / 8},${12 + amp} ${(period * 7) / 8},${12 + amp} ${period},12 ` +
    `C${period + period / 8},${12 - amp} ${period + (period * 3) / 8},${12 - amp} ${period * 1.5},12 ` +
    `C${period + (period * 5) / 8},${12 + amp} ${period + (period * 7) / 8},${12 + amp} ${period * 2},12 ` +
    `L${period * 2},24 L0,24 Z' fill='url(#g)'/>` +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};

const SURFACE_A = wave(150, 5, 0.95);
const SURFACE_B = wave(240, 2.2, 0.42);

/** Soft diagonal bands — light moving under the surface. Faint on purpose. */
const SHIMMER =
  'repeating-linear-gradient(102deg, rgba(150,240,255,0.05) 0px, rgba(150,240,255,0.05) 34px, rgba(150,240,255,0) 34px, rgba(150,240,255,0) 96px)';

/**
 * The water, filling whatever box it is given.
 *
 * It fills by default rather than carrying a size of its own, because it began with
 * `h-full w-full` and let a caller override that with its own size classes — and
 * the two collided on the same property, leaving the element 192 pixels wide and
 * zero tall. The water was rendering; it was just nowhere. Filling the parent is
 * both simpler and impossible to get wrong, because the parent always has a size.
 */
export function WaterFill({ progressPct, className }: { progressPct: number; className?: string }) {
  // Clamped, because a session can be reset while the level is mid-animation.
  const level = Math.min(100, Math.max(0, progressPct));
  /**
   * No air above the water means no interface to draw. Past this the crest glow on
   * the body is enough, and a wave drawn at the top of a full circle reads as a seam
   * rather than as a surface.
   */
  const hasSurface = level > 0.4 && level < 94;

  return (
    <div
      className={cn('relative h-full w-full overflow-hidden rounded-full', className)}
      aria-hidden="true"
    >
      {/* The tube: the empty space the water sits in. Static, so it costs nothing. */}
      <div
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(120% 100% at 50% 25%, #0b1930 0%, #060e1e 62%, #03070f 100%)',
        }}
      />

      {/* The water mass. Height is the only thing React changes here, and that is
          once an hour — the drain eases over about a second and is then done. */}
      <div
        className="absolute inset-x-0 bottom-0 overflow-hidden"
        style={{
          height: `${level}%`,
          transition: 'height 420ms cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(to top, #00265e 0%, #00447f 26%, #00699b 58%, #1a9fc4 84%, #4fd4ec 100%)',
          }}
        />

        {/* Light drifting under the surface. Translating, so the compositor does it. */}
        <div
          className="absolute inset-y-0 -left-[62%] w-[124%] will-change-transform"
          style={{ backgroundImage: SHIMMER, animation: 'water-drift 13s linear infinite' }}
        />

        {/* The crest, softened so it reads as light on a surface rather than a rule. */}
        <div
          className="absolute inset-x-0 top-0 h-2"
          style={{
            background: 'linear-gradient(to right, rgba(190,250,255,0.1), rgba(226,252,255,0.85) 50%, rgba(190,250,255,0.1))',
            boxShadow: '0 -3px 16px 2px rgba(125,240,255,0.4)',
          }}
        />
      </div>

      {/* The surface, straddling the waterline.
          Each strip is twice the width of the circle and clipped by it, so
          translating it gives a moving edge without anything being repainted.
          Two at different widths and speeds, so the two never phase-lock and the
          surface never visibly repeats. */}
      {hasSurface && (
        <>
          <div className="absolute inset-x-0 h-0" style={{ bottom: `${level}%` }}>
            <div
              className="absolute left-0 -bottom-[13px] h-[26px] w-[200%] will-change-transform"
              style={{
                backgroundImage: SURFACE_B,
                backgroundRepeat: 'repeat-x',
                backgroundSize: '78% 26px',
                animation: 'water-travel 11s linear infinite',
              }}
            />
          </div>
          <div className="absolute inset-x-0 h-0" style={{ bottom: `${level}%` }}>
            <div
              className="absolute left-0 -bottom-[13px] h-[26px] w-[200%] will-change-transform"
              style={{
                backgroundImage: SURFACE_A,
                backgroundRepeat: 'repeat-x',
                backgroundSize: '48% 26px',
                animation: 'water-travel 7s linear infinite reverse',
              }}
            />
          </div>
        </>
      )}

      {/* The glass: the rim, the glow and the inner shadow.
          These belonged to the canvas element when this was a shader, so replacing it
          with plain elements silently took them with it and left an invisible circle
          in focus mode. The tube now owns its own appearance. */}
      <div
        className="absolute inset-0 rounded-full border-[6px] border-slate-800"
        style={{ boxShadow: '0 0 40px rgba(0,180,255,0.4), inset 0 0 34px 8px rgba(0, 8, 24, 0.55)' }}
      />
    </div>
  );
}

/**
 * Both animations touch `transform` and nothing else. That is the entire point,
 * and it is why `will-change: transform` appears on these elements and nowhere
 * else: the compositor is told what will move, and the main thread is left alone.
 */
const KEYFRAMES = `
@keyframes water-travel {
  from { transform: translate3d(0, 0, 0); }
  to   { transform: translate3d(-50%, 0, 0); }
}
@keyframes water-drift {
  from { transform: translate3d(0, 0, 0); }
  to   { transform: translate3d(50%, 0, 0); }
}
`;

let injected = false;

/**
 * Installed on import rather than on first render, so the surface is already
 * moving by the time the first frame is painted and does not snap into place.
 */
export function ensureWaterKeyframes(): void {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  if (document.getElementById('thetodo-water-keyframes')) return;
  const style = document.createElement('style');
  style.id = 'thetodo-water-keyframes';
  style.textContent = KEYFRAMES;
  document.head.appendChild(style);
}

if (typeof document !== 'undefined') ensureWaterKeyframes();