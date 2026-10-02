import { useEffect, useRef } from 'react';

const VERTEX_SHADER_SRC = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `
precision mediump float;

uniform float u_time;
uniform vec2 u_resolution;
uniform float u_fill; // 0.0 .. 1.0

// Hash / noise for caustics
vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 18.5453);
}

float voronoi(in vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float res = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash2(n + g);
      o = 0.5 + 0.5 * sin(u_time * 0.6 + 6.2831 * o);
      float d = distance(g + o, f);
      if (d < res) res = d;
    }
  }
  return res;
}

void main() {
  // Map to 0..1 uv space, y up
  vec2 uv = gl_FragCoord.xy / u_resolution;

  // Three overlapping sine waves with different frequency/speed for the surface
  float wave1 = sin(uv.x * 12.0 + u_time * 1.6) * 0.012;
  float wave2 = sin(uv.x * 20.0 - u_time * 2.3 + 1.7) * 0.008;
  float wave3 = cos(uv.x * 7.0 + u_time * 1.1) * 0.016;
  float waveHeight = wave1 + wave2 + wave3;

  float surfaceY = u_fill + waveHeight;

  // Above the waterline: fully transparent (circle's top stays empty)
  if (uv.y > surfaceY) {
    discard;
  }

  // Depth from surface (0.0 at surface, increases downward)
  float depth = surfaceY - uv.y;

  // Base ocean gradient (deep sea → tropical crest)
  vec3 deepBlue  = vec3(0.0, 0.15, 0.4);
  vec3 midBlue   = vec3(0.0, 0.40, 0.7);
  vec3 cyanCrest = vec3(0.0, 0.75, 0.95);

  vec3 color = mix(cyanCrest, midBlue, smoothstep(0.0, 0.30, depth));
  color = mix(color, deepBlue, smoothstep(0.22, 0.85, depth));

  // Underwater light caustics (scaled voronoi shimmering)
  vec2 cavUV = uv * vec2(6.0, 10.0);
  float cav = voronoi(cavUV);
  float caustics = pow(1.0 - cav, 4.0) * 0.55 * smoothstep(0.65, 0.05, depth);
  color += caustics * vec3(0.20, 0.60, 0.75);

  // Specular highlight at the surface (soft glow following the wave crest)
  float crestDist = abs(uv.y - surfaceY);
  float spec = smoothstep(0.02, 0.0, crestDist);
  // Highlight shimmers along x with time — boosted for "liquid glass" feel
  spec *= 0.8 + 0.5 * sin(uv.x * 30.0 + u_time * 3.0);
  color += spec * vec3(0.9, 1.0, 1.0) * 0.85;

  // Slight vignette inside the circle for spherical feel
  vec2 c = uv - 0.5;
  float vig = 1.0 - dot(c, c) * 0.9;
  color *= vig;

  gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * Frame budget.
 *
 * Measured, not guessed — `tools/bench-water.cjs` runs the shader above at these
 * settings and samples real CPU from Windows:
 *
 *   256px, drawing continuously   6.22 s CPU/s
 *   256px, capped at 20fps        0.99 s CPU/s
 *   256px, capped at 12fps        0.90 s CPU/s
 *   128px, capped at 12fps        0.32 s CPU/s   <- what this uses
 *   paused                        0.05 s CPU/s
 *
 * Nineteen times less, and the reason is that cost followed the number of draws and
 * nothing else. The waves move at 1.1 to 3.0 radians a second — the fastest is a
 * highlight that completes a cycle every two seconds — so at twelve frames a second
 * there are still twenty-five samples across it. The previous version drew about
 * sixty of them per second for something nobody can tell apart, and that is what
 * held a GPU process at 6% indefinitely.
 *
 * Sixty is kept only for the second after the water level actually changes, which
 * is the one movement a person would notice being stepped.
 *
 * **On memory, what the measurement does *not* show:** a separate run compared
 * leaving the animation with cancelling it against deleting the shaders, program
 * and buffer and losing the context. The GPU process held the same either way. So
 * the teardown below is correct hygiene — it returns the objects deterministically
 * instead of at the collector's convenience — but it is not where a few dozen
 * megabytes were going, and the GPU process in Task Manager is a fixed baseline
 * Chromium cost rather than something this shader allocated.
 */
const IDLE_FRAME_MS = 83; // 12fps, for the ambient shimmer
const ACTIVE_FRAME_MS = 16; // 60fps, only while the water level is moving
/** How long after a change the level keeps animating smoothly. */
const SETTLE_MS = 1200;
const RENDER_SIZE = 128;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader');
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
}

export function FocusWaterShader({ progressPct }: { progressPct: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fillRef = useRef(progressPct);
  /** The level the last frame drew, so a change is what asks for the faster rate. */
  const drawnFillRef = useRef(-1);
  const untilSettledRef = useRef(0);

  useEffect(() => {
    fillRef.current = Math.min(100, Math.max(0, progressPct)) / 100;
    // Only a real change earns the expensive frames. The eased drain updates every
    // frame, so this is what makes it smooth, and the ambient shimmer never sets it.
    if (Math.abs(fillRef.current - drawnFillRef.current) > 0.0004) {
      untilSettledRef.current = performance.now() + SETTLE_MS;
    }
  }, [progressPct]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    /**
     * Motion is opt-out rather than opt-in.
     *
     * Someone who has asked the operating system for less motion gets a still
     * frame — one draw, then nothing — rather than an animation they did not ask
     * for and cannot easily refuse.
     */
    const prefersStill = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });
    if (!gl) return;

    let program: WebGLProgram | null = null;
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let buffer: WebGLBuffer | null = null;
    let rafId = 0;
    let running = true;

    try {
      vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);

      program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.error('Program link error:', gl.getProgramInfoLog(program));
        return;
      }
      gl.useProgram(program);

      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );

      const positionLoc = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(positionLoc);
      gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

      const uTime = gl.getUniformLocation(program, 'u_time');
      const uResolution = gl.getUniformLocation(program, 'u_resolution');
      const uFill = gl.getUniformLocation(program, 'u_fill');

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const startTime = performance.now();
      let lastDrawn = 0;

      /**
       * Whether this canvas is actually visible.
       *
       * An observer rather than a prop, so it costs nothing to ask and does not
       * re-render anything when the answer changes.
       */
      const onScreenRef = { current: true };
      const observer =
        typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver((entries) => {
              for (const e of entries) onScreenRef.current = e.isIntersecting;
            })
          : null;
      observer?.observe(canvas);

      const drawFrame = (now: number) => {
        if (!running) return;
        rafId = requestAnimationFrame(drawFrame);

        /**
         * Stop drawing entirely when nobody can see it.
         *
         * The window being hidden, minimised or scrolled away is the most common
         * state for something like this, and a hidden animation that keeps
         * submitting frames is the clearest waste there is. The loop stays
         * scheduled — that costs nothing measurable — but no draw is issued, so no
         * work reaches the GPU.
         */
        if (document.visibilityState === 'hidden' || !onScreenRef.current) return;

        const budget = now < untilSettledRef.current ? ACTIVE_FRAME_MS : IDLE_FRAME_MS;
        if (now - lastDrawn < budget) return;
        lastDrawn = now;

        gl.uniform1f(uTime, (now - startTime) / 1000);
        gl.uniform2f(uResolution, canvas.width, canvas.height);
        gl.uniform1f(uFill, fillRef.current);
        drawnFillRef.current = fillRef.current;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // Reduced motion: one frame is the whole animation.
        if (prefersStill) running = false;
      };

      rafId = requestAnimationFrame(drawFrame);

      return () => {
        running = false;
        cancelAnimationFrame(rafId);
        observer?.disconnect();

        /**
         * Hand everything back, now rather than at the next collection.
         *
         * Cancelling the animation leaves two compiled shaders, a linked program
         * and a buffer alive. Returning them deliberately is correct, and it is
         * what this component does — but it is worth being honest that measuring it
         * found no difference in the GPU process's memory, so this is tidiness
         * rather than a saving.
         */
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      };
    } catch (err) {
      console.error('WebGL init failed:', err);
    }
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={RENDER_SIZE}
      height={RENDER_SIZE}
      // The canvas is smaller than it is drawn, and the browser scales it smoothly.
      // A soft gradient with slow noise underneath does not survive the resolution,
      // so this is a quarter of the pixels for no visible change.
      className="w-64 h-64 rounded-full border-[6px] border-slate-800 shadow-[0_0_40px_rgba(0,180,255,0.4)] bg-slate-900/40"
    />
  );
}