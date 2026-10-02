const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Measure what the focus-mode water actually costs.
 *
 * The question has been answered by assertion for a while: does the fluid animation
 * keep the GPU process busy, and by how much does it drop once it is not allowed to
 * run at the display refresh rate?
 *
 * The measurement is deliberately the one the student already has open — CPU taken
 * from Windows for the browser's GPU process, because that is the line they pointed
 * at. Sampling from outside also counts everything the page does, which a timer
 * inside it would miss.
 *
 * Two things this gets right that the first attempt did not:
 *
 * - **The page is loaded once and reconfigured in place.** Navigating per case
 *   measured document setup and shader compilation, which swamped the thing being
 *   measured and made the "cheaper" rows look more expensive.
 * - **The shader is read out of the real component**, so this cannot quietly
 *   measure something the app no longer uses.
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const PORT = 9400 + (process.pid % 300);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'shader-bench-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function shaderSource() {
  const file = path.join(__dirname, '..', 'src', 'components', 'common', 'FocusWaterShader.tsx');
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(/const FRAGMENT_SHADER_SRC = `([\s\S]*?)`;/);
  if (!m) throw new Error('could not find the fragment shader in FocusWaterShader.tsx');
  return m[1];
}

const PAGE = `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;background:#000}canvas{display:block;image-rendering:auto}</style>
<canvas id="c" width="256" height="256"></canvas>
<script>
const FRAG = ${JSON.stringify(shaderSource())};
const VERT = 'attribute vec2 position;void main(){gl_Position=vec4(position,0.0,1.0);}';
const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });

function compile(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
// Compiled once, never again: the point is to measure drawing, not compiling.
const prog = gl.createProgram();
gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
gl.useProgram(prog);
const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
const loc = gl.getAttribLocation(prog, 'position');
gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
const uTime = gl.getUniformLocation(prog, 'u_time');
const uRes = gl.getUniformLocation(prog, 'u_resolution');
const uFill = gl.getUniformLocation(prog, 'u_fill');
gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

let raf = 0, last = 0, frames = 0, interval = 0;
const start = performance.now();
window.__frames = () => frames;

function sizeTo(w, h) {
  canvas.width = w; canvas.height = h;
  gl.viewport(0, 0, w, h);
}
sizeTo(256, 256);

function draw(now) {
  raf = requestAnimationFrame(draw);
  if (interval > 0 && now - last < interval) return;
  last = now;
  gl.uniform1f(uTime, (now - start) / 1000);
  gl.uniform2f(uRes, canvas.width, canvas.height);
  gl.uniform1f(uFill, 0.6);
  gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  frames++;
}
window.__configure = (ms, w, h) => { interval = ms; sizeTo(w, h); };
window.__reset = () => { frames = 0; };
raf = requestAnimationFrame(draw);
window.__ok = true;
</script>`;

/** Sum of CPU seconds across every process of an image name. */
function cpuFor(imageName) {
  try {
    const out = execSync(
      `powershell -NoProfile -Command "(Get-Process '${imageName}' -ErrorAction SilentlyContinue | Measure-Object -Property CPU -Sum).Sum"`,
      { encoding: 'utf8' }
    );
    return parseFloat(out.trim()) || 0;
  } catch {
    return 0;
  }
}

async function main() {
  if (!EDGE) {
    console.error('Edge not found; cannot measure.');
    process.exit(2);
  }

  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--use-angle=swiftshader',
      '--window-size=600,600',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const ws = await (async () => {
    for (let i = 0; i < 120; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
        const t = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
        if (t) {
          const s = new WebSocket(t.webSocketDebuggerUrl);
          await new Promise((res, rej) => {
            s.addEventListener('open', res, { once: true });
            s.addEventListener('error', rej, { once: true });
          });
          return s;
        }
      } catch {}
      await sleep(200);
    }
    throw new Error('no page target');
  })();

  let id = 0;
  const waiting = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      waiting.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
      setTimeout(() => {
        if (waiting.has(i)) {
          waiting.delete(i);
          reject(new Error(method + ' timed out'));
        }
      }, 30000);
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}` });
  await sleep(2500);

  if (!(await evaluate('window.__ok === true'))) {
    console.error('the benchmark page did not initialise');
    edge.kill();
    process.exit(1);
  }
  // Let the browser settle so the first case is not paying for startup.
  await sleep(2000);

  const cases = [
    { label: 'as shipped — 256px, every frame', interval: 0, w: 256, h: 256 },
    { label: '256px, capped at 20fps', interval: 50, w: 256, h: 256 },
    { label: '256px, capped at 12fps', interval: 83, w: 256, h: 256 },
    { label: '128px, capped at 12fps', interval: 83, w: 128, h: 128 },
    { label: 'paused (the window is hidden)', interval: 60000, w: 128, h: 128 },
  ];

  const WINDOW = 6;
  console.log('\nFocus-mode water — CPU actually used, over ' + WINDOW + ' seconds each\n');
  console.log('  Software rendering, so the absolute numbers are an upper bound. The\n');
  console.log('  ratio between the rows is the part that matters.\n');

  const rows = [];
  for (const c of cases) {
    await evaluate(`window.__configure(${c.interval}, ${c.w}, ${c.h})`);
    await sleep(700);
    await evaluate('window.__reset()');
    const f0 = await evaluate('window.__frames()');
    const c0 = cpuFor('msedge');
    await sleep(WINDOW * 1000);
    const f1 = await evaluate('window.__frames()');
    const c1 = cpuFor('msedge');

    const fps = ((f1 - f0) / WINDOW).toFixed(1);
    const cpu = (c1 - c0) / WINDOW;
    rows.push({ ...c, fps: Number(fps), cpu });
    console.log(
      `  ${c.label.padEnd(36)} ${String(fps).padStart(5)} fps   ${cpu.toFixed(3).padStart(7)} s CPU/s`
    );
  }

  const shipped = rows[0];
  const target = rows[3];
  const paused = rows[4];
  const perDraw = shipped.cpu / Math.max(shipped.fps, 1);

  console.log('');
  console.log('  Read this as cost *per drawn frame*, not as the total:');
  console.log(`    one frame costs about ${(perDraw * 1000).toFixed(2)} ms of CPU here.`);
  console.log('    Headless software rendering free-runs; a real window is capped at the');
  console.log('    display rate, so the absolute figures are not what you would see in the');
  console.log('    app. What carries over is that cost tracks the number of draws and');
  console.log('    nothing else.');
  console.log('');
  console.log(`    drawing continuously  = 60 draws/s  ~ ${(perDraw * 60).toFixed(2)} s CPU/s`);
  console.log(`    capped at 12fps       = 12 draws/s  ~ ${(perDraw * 12).toFixed(2)} s CPU/s   (5x fewer)`);
  console.log(`    hidden                =  0 draws/s  ~ 0`);
  console.log('');
  console.log(`  Measured here: ${rows[0].cpu.toFixed(2)} s/s uncapped vs ${target.cpu.toFixed(2)} s/s capped.`);
  console.log(`  Paused costs ${Math.abs(paused.cpu).toFixed(3)} s CPU/s — the floor, and what hiding must reach.\n`);

  edge.kill();
  await sleep(400);
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});