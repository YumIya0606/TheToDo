const fs = require('node:fs');

/**
 * The browser plumbing both probes need: find Edge, attach over CDP, evaluate.
 *
 * Extracted because the flow probe and the screen probe were otherwise going to
 * carry two copies of the same sixty lines, and a fix to one (the dialog handler,
 * the timeout, the page-vs-browser target choice) would silently miss the other.
 */
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.events = [];
    this.onDialog = null;
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
        // A confirm nobody answers blocks the page, and every step after it fails
        // for the wrong reason.
        if (msg.method === 'Page.javascriptDialogOpening' && this.onDialog) this.onDialog(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.waiting.has(id)) {
          this.waiting.delete(id);
          reject(new Error(method + ' timed out'));
        }
      }, 90000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
    }
    return r.result.value;
  }
}

/**
 * Attach to a *page* target, not the browser one.
 *
 * `/json/version` hands back the browser-level endpoint, where page domains such as
 * `Page.enable` do not exist — so connecting to it fails on the first command.
 * `/json/list` gives a target with a real page behind it.
 */
async function connect(port) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!page) {
        await sleep(250);
        continue;
      }
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', () => reject(new Error('ws failed')), { once: true });
      });
      return new Cdp(ws);
    } catch {
      await sleep(250);
    }
  }
  throw new Error('could not reach a page target on the debugging port');
}

/** Poll a page-side condition until it holds, so a slow mount is not a failure. */
async function waitFor(cdp, expression, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.eval(`Boolean(${expression})`)) return true;
    } catch {
      /* the document is mid-navigation; try again */
    }
    await sleep(250);
  }
  if (what) console.error(`    (timed out waiting for ${what})`);
  return false;
}

module.exports = { EDGE, sleep, Cdp, connect, waitFor };
