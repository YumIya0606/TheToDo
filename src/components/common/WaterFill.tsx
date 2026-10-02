import { cn } from '@/lib/utils';

/**
 * The focus-mode water.
 *
 * It was a WebGL shader, which was made cheaper twice and got worse both times. A
 * fragment shader invents new pixels, so it must run every frame and its cost is
 * per-pixel by definition — measured at 6.2 s of CPU per second, with every way
 * down making it look worse: fewer frames made it steppy, fewer pixels made it
 * blocky. **CSS moves things without drawing them**, so this is compositor-only.
 * Measured: the animation costs nothing measurable, against 6.22 s/s for the shader.
 *
 * This is the established technique rather than one I worked out — two inline SVG
 * wave layers, each twice the width of the tube and translated by half its own
 * width, which is what makes the loop seamless. Two details matter and both were
 * wrong in the hand-rolled version:
 *
 * - **The wave has to be an SVG element, not a CSS background.** As a background it
 *   needs a `background-size` in both axes to match the element, and guessing it
 *   squashed the crests into lumps. As an element the path's own coordinates
 *   define the shape.
 * - **The path must start and end at the same height**, or the loop jumps. Both
 *   layers here cover exactly two whole periods, and are translated by precisely
 *   half their width.
 *
 * The level is animated with `transform: translateY`, not `height`, so the water
 * rising is compositor work too — the one thing React changes is a number once
 * an hour, and the browser does the moving between them.
 */

/** How thick the rim is. The water is inset by this, so it never reaches it. */
const RIM = 6;
/**
 * As a CSS length.
 *
 * Written out rather than passed as a number: React only appends `px` to a fixed
 * list of properties, and `inset` is not on it — so `inset: 6` is not `6px`, it is
 * invalid and silently dropped, which left the water inset by nothing and the tube
 * rendering with no rim at all.
 */
const RIM_PX = `${RIM}px`;

/**
 * Two whole sine periods across the viewBox, so the start and end of the path are
 * the same height and translating by exactly half the width loops without a seam.
 */
const WAVE_PATH =
  'M0,14 C120,4 240,24 360,14 C480,4 600,24 720,14 C840,4 960,24 1080,14 C1200,4 1320,24 1440,14 L1440,32 L0,32 Z';

interface WaveLayerProps {
  /** Slower and deeper behind, quicker and shallower in front — the parallax is
   *  what makes it look like water rather than a scrolling texture. */
  duration: number;
  reverse?: boolean;
  fill: string;
  opacity: number;
  /** Slightly different geometry, so the two never line up into a visible beat. */
  amplitude: number;
}

function WaveLayer({ duration, reverse, fill, opacity, amplitude }: WaveLayerProps) {
  const path = WAVE_PATH.replace(
    /C120,4 240,24/g,
    `C120,${14 - amplitude} 240,${14 + amplitude}`
  );
  return (
    <div
      className="absolute left-0 w-[200%] will-change-transform"
      style={{ bottom: '100%', animation: `water-travel ${duration}s linear infinite${reverse ? ' reverse' : ''}` }}
    >
      <svg
        viewBox="0 0 1440 32"
        preserveAspectRatio="none"
        className="block h-5 w-full"
        style={{ marginBottom: '-1px' }}
        aria-hidden="true"
      >
        <path d={path} fill={fill} fillOpacity={opacity} />
      </svg>
    </div>
  );
}

export function WaterFill({ progressPct, className }: { progressPct: number; className?: string }) {
  // Clamped, because a session can be reset while the level is mid-animation.
  const level = Math.min(100, Math.max(0, progressPct));
  /**
   * A full tube has no air above the water, so there is no interface to draw —
   * and a wave along the top of a full circle reads as a seam.
   */
  const hasSurface = level > 0.5 && level < 97;

  return (
    <div
      className={cn('relative h-full w-full overflow-hidden rounded-full', className)}
      aria-hidden="true"
    >
      {/* The empty tube above the water. Static, so it costs nothing. */}
      <div
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(115% 100% at 50% 22%, #0b1a33 0%, #060e1e 60%, #03070f 100%)',
        }}
      />

      {/*
        The water. Full height, pushed down by whatever is left to fill — so the
        level is a transform, which the compositor owns, rather than a height,
        which it does not. `bottom: 100%` on the wave layers puts them exactly on
        its top edge, so the waves move with the water rather than being placed
        near it.

        It is inset by the width of the rim, which is the actual fix for the water
        appearing outside the border. That was not a clipping problem: the tube
        clips correctly, and the geometry probe confirmed it. The water was being
        painted *on top of* the rim instead of behind it, because `transform`
        promotes the water to its own composited layer and a composited layer is
        painted above ordinary content regardless of the order it appears in the
        DOM. Not having the water reach the rim at all removes the question.
      */}
      <div
        className="absolute overflow-hidden"
        style={{
          inset: RIM_PX,
          transform: `translateY(${(100 - level).toFixed(3)}%)`,
          transition: 'transform 420ms cubic-bezier(0.4, 0, 0.2, 1)',
          // Below the rim explicitly. `z-index` is what settles an ordering
          // between a promoted layer and a plain element; DOM order alone does not.
          zIndex: 0,
        }}
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(to bottom, #4fd4ec 0%, #1a9fc4 6%, #00699b 26%, #00447f 52%, #00265e 100%)',
          }}
        />

        {/* Light moving under the surface. Translating, so it is the compositor's. */}
        <div
          className="absolute inset-y-0 -left-[62%] w-[124%] opacity-60 will-change-transform"
          style={{
            backgroundImage:
              'repeating-linear-gradient(104deg, rgba(160,242,255,0.06) 0px, rgba(160,242,255,0.06) 36px, rgba(160,242,255,0) 36px, rgba(160,242,255,0) 108px)',
            animation: 'water-drift 15s linear infinite',
          }}
        />

        {hasSurface && (
          <>
            <WaveLayer duration={9} amplitude={7} fill="#1a9fc4" opacity={0.55} />
            <WaveLayer duration={6} reverse amplitude={5} fill="#7df0ff" opacity={0.85} />
          </>
        )}

        {/*
          The meniscus: light gathering where water meets glass. Hidden when the
          tube is full, because a bright line across the top of a full circle reads
          as a seam rather than as a surface.
        */}
        {hasSurface && (
          <div
            className="absolute inset-x-0 top-0 h-[3px]"
            style={{
              background:
                'linear-gradient(to right, rgba(190,250,255,0.05), rgba(232,253,255,0.7) 50%, rgba(190,250,255,0.05))',
            }}
          />
        )}
      </div>

      {/*
        The glass: rim, glow and inner shadow.

        Promoted to its own layer and given an explicit z-index, for the same
        reason the water was: the water is composited by its transform, and a
        composited layer paints above anything that is not — including a border
        that appears later in the DOM. Without this the rim was being drawn under
        the water at the lower left and right, which read as the water escaping
        the circle when it was actually drawing over the edge of it.
      */}
      <div
        className="absolute rounded-full border-slate-800 pointer-events-none"
        style={{
          inset: 0,
          borderWidth: RIM_PX,
          // Stated rather than left to a utility class. `border-slate-800` only
          // sets the colour; the style came from the `border-[6px]` class that was
          // removed when this moved to inline styles, and a border with a width and
          // no style draws nothing.
          borderStyle: 'solid',
          zIndex: 1,
          // Promoting this too puts the two on equal footing, so the z-index
          // decides rather than layer promotion.
          transform: 'translateZ(0)',
          boxShadow: '0 0 40px rgba(0,180,255,0.4), inset 0 0 34px 8px rgba(0, 8, 24, 0.5)',
        }}
      />
    </div>
  );
}

/**
 * Both animations touch `transform` and nothing else. That is the entire point,
 * and it is why `will-change: transform` appears on those elements and nowhere
 * else — a hint on a static element costs memory for nothing.
 *
 * Translating by exactly half the element's own width, because each layer is
 * twice as wide as the tube and holds two whole periods. That is the seamless loop.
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