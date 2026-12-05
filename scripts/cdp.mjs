#!/usr/bin/env node
// Minimal Chrome DevTools Protocol CLI (no dependencies; Node 22+ global WebSocket/fetch)
const BASE = process.env.CDP_BASE || ('http://127.0.0.1:' + (process.env.WH_CDP_PORT || '9222'));

async function http(path, method = 'GET') {
  const r = await fetch(BASE + path, { method });
  const txt = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${txt.slice(0, 300)}`);
  try { return JSON.parse(txt); } catch { return txt; }
}

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error('ws error: ' + (e.message || e)));
      this.ws.onmessage = (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
        } else if (msg.method) {
          const hs = this.handlers.get(msg.method) || [];
          for (const h of hs) { try { h(msg.params); } catch { } }
        }
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, cb) {
    const a = this.handlers.get(method) || [];
    a.push(cb); this.handlers.set(method, a);
  }
  close() { try { this.ws.close(); } catch { } }
}

async function pageClient(targetId) {
  const tabs = await http('/json/list');
  const t = tabs.find((x) => x.id === targetId);
  if (!t) throw new Error('target not found: ' + targetId + ' ; tabs=' + tabs.map(x => x.id).join(','));
  const c = new CDP(t.webSocketDebuggerUrl);
  await c.connect();
  return c;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitLoad(c, timeout = 45000) {
  await c.send('Page.enable');
  let loaded = false;
  c.on('Page.loadEventFired', () => { loaded = true; });
  const t0 = Date.now();
  while (!loaded && Date.now() - t0 < timeout) await sleep(150);
  return loaded;
}

const cmd = process.argv[2];

try {
  if (cmd === 'tabs') {
    const tabs = await http('/json/list');
    for (const t of tabs) console.log(JSON.stringify({ id: t.id, type: t.type, title: (t.title || '').slice(0, 60), url: (t.url || '').slice(0, 160) }));
  } else if (cmd === 'open') {
    const url = process.argv[3];
    const t = await http('/json/new?' + encodeURIComponent(url), 'PUT');
    console.log(JSON.stringify({ id: t.id, url: t.url }));
  } else if (cmd === 'close') {
    await http('/json/close/' + process.argv[3]);
    console.log('closed');
  } else if (cmd === 'nav') {
    const c = await pageClient(process.argv[3]);
    const url = process.argv[4];
    await c.send('Page.enable');
    let loaded = false;
    c.on('Page.loadEventFired', () => { loaded = true; });
    await c.send('Page.navigate', { url });
    const t0 = Date.now();
    while (!loaded && Date.now() - t0 < 45000) await sleep(150);
    console.log(JSON.stringify({ loaded, url }));
    c.close();
  } else if (cmd === 'shot') {
    const c = await pageClient(process.argv[3]);
    const out = process.argv[4];
    const full = process.argv.includes('--full');
    await c.send('Page.enable');
    const params = { format: 'png', captureBeyondViewport: full };
    if (full) {
      const m = await c.send('Page.getLayoutMetrics');
      const cs = m.cssContentSize || m.contentSize;
      params.clip = { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.ceil(cs.height), scale: 1 };
    }
    const r = await c.send('Page.captureScreenshot', params);
    const fs = await import('node:fs');
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    console.log(JSON.stringify({ ok: true, path: out, bytes: Buffer.from(r.data, 'base64').length }));
    c.close();
  } else if (cmd === 'eval') {
    const c = await pageClient(process.argv[3]);
    let expr = process.argv[4];
    if (expr && expr.startsWith('@')) {
      const fs = await import('node:fs');
      expr = fs.readFileSync(expr.slice(1), 'utf8');
    }
    const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 120000 });
    console.log(JSON.stringify(r.result ?? r, null, 1));
    c.close();
  } else if (cmd === 'cookies') {
    const c = await pageClient(process.argv[3]);
    await c.send('Network.enable');
    const r = await c.send('Network.getCookies', { urls: process.argv[4] ? [process.argv[4]] : undefined });
    console.log(JSON.stringify(r.cookies, null, 1));
    c.close();
  } else if (cmd === 'net') {
    const c = await pageClient(process.argv[3]);
    const ms = parseInt(process.argv[4] || '8000', 10);
    await c.send('Network.enable');
    const reqs = new Map();
    c.on('Network.requestWillBeSent', (p) => {
      reqs.set(p.requestId, { url: p.request.url, method: p.request.method, type: p.type, postData: p.request.postData, headers: p.request.headers });
    });
    c.on('Network.responseReceived', (p) => {
      const r = reqs.get(p.requestId);
      if (r) { r.status = p.response.status; r.mime = p.response.mimeType; }
    });
    await sleep(ms);
    for (const r of reqs.values()) {
      console.log(JSON.stringify({ method: r.method, status: r.status, type: r.type, url: r.url, postData: r.postData ? r.postData.slice(0, 800) : undefined }));
    }
    c.close();
  } else if (cmd === 'click') {
    const c = await pageClient(process.argv[3]);
    const x = Number(process.argv[4]);
    const y = Number(process.argv[5]);
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sleep(80);
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(50);
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    console.log(JSON.stringify({ clicked: [x, y] }));
    c.close();
  } else if (cmd === 'key') {
    const c = await pageClient(process.argv[3]);
    const key = process.argv[4];
    const code = process.argv[5] || key;
    const text = process.argv[6];
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: Number(process.env.VK || 0) || undefined, text });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
    console.log(JSON.stringify({ key }));
    c.close();
  } else if (cmd === 'info') {
    const c = await pageClient(process.argv[3]);
    const r = await c.send('Runtime.evaluate', { expression: '({url: location.href, title: document.title, readyState: document.readyState})', returnByValue: true });
    console.log(JSON.stringify(r.result.value, null, 1));
    c.close();
  } else {
    console.error('usage: cdp.mjs tabs|open|close|nav|shot|eval|cookies|net|info ...');
    process.exit(2);
  }
} catch (e) {
  console.error('ERR', e.message);
  process.exit(1);
}
