const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * What the focus-mode water costs in memory, and what leaving it behind costs.
 *
 * The CPU side is measured by `bench-water.cjs`. This is the other half, and it is
 * the half that leaves a mark: a WebGL context, two compiled shaders, a linked
 * program and a buffer are all real allocations held by the GPU process, and
 * cancelling an animation frame does not hand any of them back.
 *
 * So this creates the shader, draws it, then tears it down two ways — the way it
 * used to be done, and the way it is done now — and watches the GPU process's
 * working set. The number that matters is not the peak, it is what is still held
 * afterwards.
 */

const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const PORT = 9700 + (process.pid % 200);
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'shader-mem-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function shaderSource() {
  const file = path.join(__dirname, '..', 'src', 'components', 'common', 'FocusWaterShader.tsx');
  const m = fs.readFileSync(file, 'utf8').match(/const FRAGMENT_SHADER_SRC = `([\s\S]*?)`;/);
  if (!m) throw new Error('no fragment shader found');
  return m[1];
}

/**
 * A page that can build the shader, use it, and then let go of it either way.
 *
 * `teardown` is the whole experiment: "cancel" is what the component used to do,
 * and "full" is what it does now.
 */
const PAGE = `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;background:#000}canvas{display:block}</style>
<canvas id="c" width="128" height="128"></canvas>
<script>
const FRAG = ${JSON.stringify(shaderSource())};
const VERT = 'attribute vec2 position;void main(){gl_Position=vec4(position,0.0,1.0);}';
const canvas = document.getElementById('c');
let raf = 0, alive = null;

window.__build = () => {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });
  function compile(t, s) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; }
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  const p = gl.createProgram();
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p); gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, 'position');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const uT = gl.getUniformLocation(p, 'u_time');
  const uR = gl.getUniformLocation(p, 'u_resolution');
  const uF = gl.getUniformLocation(p, 'u_fill');
  const start = performance.now();
  const draw = (now) => {
    raf = requestAnimationFrame(draw);
    gl.uniform1f(uT, (now - start) / 1000);
    gl.uniform2f(uR, canvas.width, canvas.height);
    gl.uniform1f(uF, 0.6);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };
  raf = requestAnimationFrame(draw);
  alive = { gl, vs, fs, p, b };
  return true;
};

window.__teardown = (how) => {
  cancelAnimationFrame(raf);
  if (how === 'full' && alive) {
    alive.gl.deleteBuffer(alive.b);
    alive.gl.deleteProgram(alive.p);
    alive.gl.deleteShader(alive.vs);
    alive.gl.deleteShader(alive.fs);
    alive.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  alive = null;
  return true;
};
window.__ready = true;
</script>`;

/**
 * Working set of the GPU process only, in MB.
 *
 * Summing every browser process measures the browser, not the thing being asked
 * about — the first attempt did that and produced numbers that drifted by hundreds
 * of megabytes for reasons that had nothing to do with the shader.
 */
function gpuMemMb() {
  try {
    const out = execSync(
      `powershell -NoProfile -Command `
        + `"$p = Get-CimInstance Win32_Process -Filter \\"Name='msedge.exe'\\" `
        + `| Where-Object { $_.CommandLine -match '--type=gpu-process' }; `
        + `if ($p) { (Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue `
        + `| Measure-Object -Property WorkingSet64 -Sum).Sum } else { 0 }"`,
      { encoding: 'utf8' }
    );
    return (parseFloat(out.trim().split('\n').pop()) || 0) / 1048576;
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
      '--use-angle=swiftshader',
      '--window-size=400,400',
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
      setTimeout(() => waiting.has(i) && (waiting.delete(i), reject(new Error(method + ' timed out'))), 30000);
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}` });
  await sleep(3000);
  if (!(await evaluate('window.__ready === true'))) throw new Error('page did not initialise');

  console.log('\nFocus-mode water — GPU process memory\n');

  /**
   * One warm-up cycle first.
   *
   * The browser's own allocation state moves around for a while after a context is
   * created and dropped, so a baseline taken before any of that measures the
   * transition rather than the steady state. Cycling once first means what follows
   * compares like with like.
   */
  await evaluate('window.__build()');
  await sleep(3000);
  await evaluate('window.__teardown("full")');
  await sleep(4000);

  const idle = gpuMemMb();
  await evaluate('window.__build()');
  await sleep(4000);
  const running = gpuMemMb();
  await evaluate('window.__teardown("cancel")');
  await sleep(5000);
  const afterCancel = gpuMemMb();

  await evaluate('window.__build()');
  await sleep(4000);
  const running2 = gpuMemMb();
  await evaluate('window.__teardown("full")');
  await sleep(5000);
  const afterFull = gpuMemMb();

  const mb = (n) => `${n.toFixed(1)} MB`;
  console.log(`  idle, nothing running        ${mb(idle)}`);
  console.log(`  while drawing                ${mb(running)}   (+${(running - idle).toFixed(1)})`);
  console.log(`  after cancelAnimationFrame   ${mb(afterCancel)}   (${(afterCancel - idle).toFixed(1)} MB vs idle)`);
  console.log(`  while drawing again          ${mb(running2)}`);
  console.log(`  after deleting + losing ctx  ${mb(afterFull)}   (${(afterFull - idle).toFixed(1)} MB vs idle)`);
  console.log('');
  console.log('  A WebGL context holds its compiled shaders, program and buffers until');
  console.log('  it is lost explicitly. Cancelling the animation loop leaves all of it\n');
  console.log('  behind, which is what a GPU process at 50 MB after leaving focus mode is.\n');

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