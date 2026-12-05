// 飞书扫码登录 / 静默续期（工时助手 wh.weiheguang.cn）
// 关键经验（详见 references/技术方案.md）：
//   - 飞书登录二维码 TTL 只有约 40 秒，不能截图发聊天让人扫，必须做本地实时二维码网页
//   - 同一份 Chrome user-data-dir 里飞书登录态还在时，重新打开授权链接会直接弹「授权」页，
//     自动点击后 2 秒内回调拿回 token，无需扫码（token 有效期 7 天，脚本在过期前 24h 自动续期）
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {
  AUTH_URL, SITE_ORIGIN, QR_PORT, CDP, applyStealth, cdpAlive, createPage, ensureChrome,
  getPaths, killChrome, listPages, saveToken, sleep, tokenValid,
} from './lib.mjs';

export const EVAL_QR_STATE = `(() => {
  const cs = [...document.querySelectorAll('canvas')];
  if (!cs.length) return null;
  const c = cs.sort((a,b) => b.width*b.height - a.width*a.height)[0];
  const r = c.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  let refresh = null;
  for (const el of document.querySelectorAll('span,div,a,button')) {
    if ((el.innerText || '').trim() !== '刷新二维码') continue;
    const rr = el.getBoundingClientRect();
    if (rr.width < 2 || rr.height < 2) continue;
    if (rr.x >= r.x - 8 && rr.right <= r.right + 8 && rr.y >= r.y - 8 && rr.bottom <= r.bottom + 8) {
      refresh = { x: rr.x + rr.width / 2, y: rr.y + rr.height / 2 };
      break;
    }
  }
  return { x: r.x, y: r.y, w: r.width, h: r.height, refresh };
})()`;

const EVAL_CONSENT = `(() => {
  const re = /^(同意并授权|同意授权|确认授权|授权|允许|同意|继续)$/;
  for (const el of document.querySelectorAll('button,[role=button],a,span,div')) {
    const t = (el.innerText || '').trim();
    if (!re.test(t)) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) { el.click(); return t; }
  }
  return null;
})()`;

const EVAL_BODY = `(document.body && document.body.innerText) || ''`;

export function loginStatusFile() {
  return path.join(getPaths().dir, 'login-status.json');
}

export function writeLoginStatus(patch) {
  const file = loginStatusFile();
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const next = { ...cur, ...patch, updatedAt: Date.now() };
  try { fs.writeFileSync(file, JSON.stringify(next, null, 2)); } catch {}
  return next;
}

async function pickPage(log) {
  const pages = await listPages();
  let t = pages.find((p) => (p.url || '').includes('accounts.feishu.cn')) ||
          pages.find((p) => (p.url || '').includes('wh.weiheguang.cn'));
  if (!t) t = await createPage(AUTH_URL);
  return t;
}

async function connectPage(tab) {
  const page = new CDP(tab.webSocketDebuggerUrl);
  await page.connect();
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Network.enable');
  return page;
}

async function clickAt(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(60);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(50);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

async function captureQr(page, log) {
  const qs = await page.eval(EVAL_QR_STATE).catch(() => null);
  if (!qs) return { ok: false };
  if (qs.refresh) {
    log('二维码已过期，点击刷新');
    try { await clickAt(page, qs.refresh.x, qs.refresh.y); } catch (e) { log('点击刷新失败:', e.message); }
    await sleep(1200);
    return { ok: false, refreshed: true };
  }
  const shot = await page.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: qs.x, y: qs.y, width: qs.w, height: qs.h, scale: 3 },
  });
  return { ok: true, png: Buffer.from(shot.data, 'base64') };
}

/** 在页面里读 localStorage 的 token（登录成功后前端会写入） */
async function readTokenFromPage(page) {
  const ls = await page.eval(`({ token: localStorage.getItem('token')||'', userInfo: localStorage.getItem('userInfo')||'' })`).catch(() => ({}));
  if (!ls || !ls.token) return null;
  let userInfo = null;
  try { userInfo = JSON.parse(ls.userInfo); } catch {}
  return { token: ls.token, userInfo };
}

/**
 * 静默续期：复用 user-data-dir 里的飞书登录态，不扫码。
 * 成功返回 { ok:true, token }；失败（登录态失效）返回 { ok:false, reason }。
 */
export async function silentRenew({ timeoutMs = 30000, log = console.log } = {}) {
  const chrome = await ensureChrome({ log });
  let page = null;
  try {
    const tab = await pickPage(log);
    page = await connectPage(tab);
    await applyStealth(page);
    await page.send('Page.navigate', { url: AUTH_URL });
    const t0 = Date.now();
    let clicked = false;
    while (Date.now() - t0 < timeoutMs) {
      await sleep(800);
      let url = '';
      try { url = await page.eval('location.href'); } catch { continue; }
      if (url.startsWith(SITE_ORIGIN)) {
        await sleep(1200);
        const got = await readTokenFromPage(page);
        if (got) {
          saveToken(got.token, got.userInfo);
          log('登录态续期成功（静默，无需扫码）');
          return { ok: true, token: got.token, userInfo: got.userInfo };
        }
      }
      if (!clicked) {
        const body = await page.eval(EVAL_BODY).catch(() => '');
        if (/授权/.test(body) && !/扫码登录/.test(body)) {
          const c = await page.eval(EVAL_CONSENT).catch(() => null);
          if (c) { log('点击授权确认:', c); clicked = true; }
        }
      }
    }
    return { ok: false, reason: '静默续期超时：飞书网页登录态已失效，需要人工扫码' };
  } finally {
    if (page) page.close();
    if (chrome.started && chrome.pid) {
      killChrome(chrome.pid);
      log('已关闭本次启动的 headless Chrome');
    }
  }
}

const HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>工时助手 · 飞书扫码登录</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{font-family:-apple-system,"PingFang SC",sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f5f6f7;color:#1f2329}
h2{margin:12px 0 4px}.sub{color:#646a73;font-size:14px;margin-bottom:14px}
.wrap{background:#fff;border-radius:20px;padding:20px;box-shadow:0 10px 30px rgba(0,0,0,.08)}
#qr{width:460px;height:460px;image-rendering:pixelated;background:#fff;border-radius:12px;display:block}
.status{margin-top:14px;padding:8px 18px;border-radius:999px;font-size:15px;font-weight:600}
.waiting_scan{background:#fff7e6;color:#ad6800}.scanned{background:#e6f4ff;color:#0958d9}
.success{background:#f6ffed;color:#237804}.error{background:#fff1f0;color:#cf1322}
.starting,.consent{background:#f0f0f0;color:#555}.ok{font-size:56px}
</style></head><body>
<div class="ok" id="ok" style="display:none">✅</div>
<h2 id="title">工时助手 · 飞书扫码登录</h2>
<div class="sub" id="sub">请用手机「飞书 App」扫描屏幕上的二维码，并在手机上点「确认登录」</div>
<div class="wrap"><img id="qr" src="/qr.png" alt="二维码加载中…"></div>
<div class="status starting" id="status">正在准备二维码…</div>
<script>
const img=document.getElementById('qr'),st=document.getElementById('status');
let lastVer=-1;
async function tick(){
  try{
    const s=await (await fetch('/status?t='+Date.now())).json();
    st.className='status '+(s.phase||'starting'); st.textContent=s.message||s.phase;
    if(s.phase==='success'){document.getElementById('ok').style.display='block';img.style.display='none';
      document.getElementById('title').textContent='登录成功';document.getElementById('sub').textContent='已获取工时系统凭证，可以关闭本页面';return;}
    if(s.qrVersion!==lastVer){lastVer=s.qrVersion;img.src='/qr.png?v='+s.qrVersion;}
  }catch(e){}
}
tick(); setInterval(tick, 1200);
</script></body></html>`;

/**
 * 交互式扫码登录：起本地实时二维码网页，等待用户扫码，成功后保存 token。
 * 成功返回 { ok:true, token, userInfo }；超时返回 { ok:false, reason }。
 */
export async function interactiveLogin({ port = QR_PORT, timeoutMs = 0, log = console.log } = {}) {
  const state = { phase: 'starting', message: '正在打开飞书授权页…', png: null, qrVersion: 0, lastStatus: -1 };
  const setState = (patch) => {
    Object.assign(state, patch);
    writeLoginStatus({ phase: state.phase, message: state.message, port, url: state.url || '', error: state.error || '' });
    log(state.message);
  };

  const server = http.createServer((req, res) => {
    const u = req.url || '/';
    if (u === '/' || u.startsWith('/index')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(HTML);
    } else if (u.startsWith('/qr.png')) {
      if (!state.png) { res.writeHead(503); res.end('no qr yet'); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(state.png);
    } else if (u.startsWith('/status')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ phase: state.phase, message: state.message, qrVersion: state.qrVersion }));
    } else { res.writeHead(404); res.end('not found'); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  log(`实时二维码网页：http://127.0.0.1:${port}/`);

  const chrome = await ensureChrome({ log });
  let page = null;
  try {
    const tab = await pickPage(log);
    page = await connectPage(tab);
    await applyStealth(page);

    // 网络监听：二维码状态（0=init 1=等待扫码 2=已扫码 5=过期）
    const tracked = new Map();
    page.on('Network.requestWillBeSent', (p) => {
      const m = (p.request.url || '').match(/qrlogin\/(init|polling|scan|confirm|cancel)/);
      if (m) tracked.set(p.requestId, m[1]);
    });
    page.on('Network.loadingFinished', async (p) => {
      const kind = tracked.get(p.requestId);
      if (!kind) return;
      try {
        const b = await page.send('Network.getResponseBody', { requestId: p.requestId });
        const j = JSON.parse(b.body);
        const si = j && j.data && j.data.step_info;
        if (si && typeof si.status === 'number') state.lastStatus = si.status;
      } catch {}
    });

    const url0 = await page.eval('location.href').catch(() => '');
    if (/accounts\.feishu\.cn/.test(url0 || '')) await page.send('Page.reload', { ignoreCache: true });
    else await page.send('Page.navigate', { url: AUTH_URL });
    await sleep(3000);

    let lastReload = Date.now();
    let lastQrAt = 0;
    let lastConsentAt = 0;
    let lastProbe = 0;
    const t0 = Date.now();

    for (;;) {
      if (timeoutMs && Date.now() - t0 > timeoutMs) {
        setState({ phase: 'error', message: '等待扫码超时' });
        return { ok: false, reason: '等待扫码超时' };
      }
      let url = '';
      try { url = await page.eval('location.href'); } catch { await sleep(600); continue; }

      // 登录成功：已跳回工时站点
      if (url.startsWith(SITE_ORIGIN)) {
        await sleep(1200);
        const got = await readTokenFromPage(page);
        if (got) {
          saveToken(got.token, got.userInfo);
          setState({ phase: 'success', message: '✅ 登录成功，已保存凭证，可以关闭本页面' });
          await sleep(1500);
          return { ok: true, token: got.token, userInfo: got.userInfo };
        }
        await sleep(600);
        continue;
      }

      // 授权确认页自动点击
      if (Date.now() - lastProbe > 2000) {
        lastProbe = Date.now();
        const body = await page.eval(EVAL_BODY).catch(() => '');
        if (/授权/.test(body) && !/扫码登录/.test(body) && Date.now() - lastConsentAt > 2500) {
          lastConsentAt = Date.now();
          const c = await page.eval(EVAL_CONSENT).catch(() => null);
          if (c) { log('点击授权确认:', c); setState({ phase: 'consent', message: '正在确认授权…' }); await sleep(1200); continue; }
        }
        if (state.lastStatus === 2 || state.lastStatus === 3) setState({ phase: 'scanned', message: '已扫码，请在手机上点击「确认登录」…' });
      }

      // 截二维码
      if (Date.now() - lastQrAt > 1200) {
        lastQrAt = Date.now();
        try {
          const res = await captureQr(page, log);
          if (res.ok) {
            state.png = res.png;
            state.qrVersion++;
            if (state.phase === 'starting' || state.phase === 'scanned') {
              setState({ phase: 'waiting_scan', message: '请用手机飞书 App 扫描屏幕上的二维码，并在手机上确认登录' });
            }
          }
        } catch (e) { log('截取二维码失败:', e.message); }
      }

      // 二维码过期 / 长时间未扫 → 刷新页面换码
      const age = Date.now() - lastReload;
      const st = state.lastStatus;
      const scanned = st > 0 && st < 4;
      if (((st >= 4) && age > 4000) || (!scanned && age > 45000)) {
        log(`刷新登录页（二维码状态=${st}，已等待 ${Math.round(age / 1000)}s）`);
        lastReload = Date.now();
        state.lastStatus = -1;
        try { await page.send('Page.reload', { ignoreCache: true }); await sleep(2500); } catch {}
      }
      await sleep(600);
    }
  } finally {
    if (page) page.close();
    server.close();
    if (chrome.started && chrome.pid) killChrome(chrome.pid);
  }
}

/** 确保有可用 token：有效则直接返回；无效则尝试静默续期；仍失败则返回 need_scan */
export async function ensureToken({ log = console.log } = {}) {
  const saved = loadTokenSafe();
  if (saved && tokenValid(saved.token, 24)) return { ok: true, token: saved.token, renewed: false };
  if (saved) log('token 24 小时内过期，尝试静默续期…');
  else log('未找到 token，尝试静默续期…');
  const r = await silentRenew({ log });
  if (r.ok) return { ok: true, token: r.token, renewed: true };
  return { ok: false, needScan: true, reason: r.reason };
}

function loadTokenSafe() {
  try {
    const p = getPaths().token;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return j && j.token ? j : null;
  } catch { return null; }
}

export { loadTokenSafe };
