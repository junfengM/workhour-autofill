// 工时自动填报 - 共享工具库
// 路径约定：
//   技能目录 <SKILL_DIR>  = 本文件所在 scripts/ 的上一级（可分享、只读）
//   数据目录 <DATA_DIR>   = $WH_DATA_DIR 或 ~/.workhour-autofill（token、配置、Chrome profile、日志）
import os from 'node:os';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 真实部署参数只保存在用户本机；环境变量可以覆盖本地配置。
const siteSettings = loadJson(path.join(dataDir(), 'site-config.json'), {}) || {};
const setting = (value) => typeof value === 'string' ? value : '';
export const SITE_ORIGIN = process.env.WH_SITE_ORIGIN || setting(siteSettings.siteOrigin);
export const API_BASE = (process.env.WH_API_BASE || setting(siteSettings.apiBase)).replace(/\/$/, '');
export const FEISHU_CLIENT_ID = process.env.WH_FEISHU_CLIENT_ID || setting(siteSettings.feishuClientId);

export function requireSiteConfig() {
  const valid = (text, originOnly) => {
    try {
      const u = new URL(text);
      return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash
        && (!originOnly || text === u.origin);
    } catch { return false; }
  };
  if (!valid(SITE_ORIGIN, true) || !valid(API_BASE, false) || !/^cli_[a-zA-Z0-9]+$/.test(FEISHU_CLIENT_ID)) {
    throw new Error('请先在本机 site-config.json 配置已获授权的 HTTPS 工时站点、API 和飞书应用 ID。');
  }
}
export function authUrl() {
  requireSiteConfig();
  const u = new URL('https://accounts.feishu.cn/open-apis/authen/v1/authorize');
  u.search = new URLSearchParams({ client_id: FEISHU_CLIENT_ID, response_type: 'code', redirect_uri: SITE_ORIGIN + '/login' });
  return u.href;
}
export const CDP_PORT = Number(process.env.WH_CDP_PORT || 9222);
export const QR_PORT = Number(process.env.WH_QR_PORT || 8799);
export const CDP_BASE = `http://127.0.0.1:${CDP_PORT}`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 数据目录 ----------
export function dataDir() {
  return process.env.WH_DATA_DIR ? path.resolve(process.env.WH_DATA_DIR) : path.join(os.homedir(), '.workhour-autofill');
}

export function ensureDataDir() {
  const d = dataDir();
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(d).isSymbolicLink()) throw new Error('数据目录不能是符号链接');
  return d;
}

export function getPaths() {
  const d = ensureDataDir();
  return {
    dir: d,
    token: path.join(d, 'token.json'),
    config: path.join(d, 'fill-config.json'),
    records: path.join(d, 'fill-records.json'),
    log: path.join(d, 'fill.log'),
    errLog: path.join(d, 'fill.err.log'),
    loginLog: path.join(d, 'login.log'),
    profile: path.join(d, 'chrome-profile'),
  };
}

// ---------- 配置 ----------
export const DEFAULT_SCHEDULE = {
  hour: 18,
  minute: 35,
  catchupHour: 10,
  catchupMinute: 5,
  catchupLookback: 10,
};

export const EXAMPLE_DETAILS = [
  { finance_project_id: 123, tech_project_id: 456, work_type_id: 1, hours: 8, remark: '' },
];

export const DEFAULT_CONFIG = {
  skipWeekends: true,
  fillMakeupWorkdays: true,
  schedule: { ...DEFAULT_SCHEDULE },
  details: [...EXAMPLE_DETAILS],
};

export function loadJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function loadConfig(file = getPaths().config) {
  const raw = loadJson(file, null);
  if (!raw || !Array.isArray(raw.details) || !raw.details.length) return null;
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    schedule: { ...DEFAULT_SCHEDULE, ...(raw.schedule || {}) },
    details: raw.details,
  };
}

export function saveConfig(cfg, file = getPaths().config) {
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
}

// ---------- 日志 ----------
export function makeLogger(logFile = getPaths().log, opts = {}) {
  return (...args) => {
    const line = `[${new Date().toISOString()}] ${args
      .map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))
      .join(' ')}`;
    console.log(line);
    try { fs.appendFileSync(logFile, line + '\n'); } catch {}
  };
}

// ---------- Token ----------
export function decodeJwt(token) {
  try {
    const part = String(token).split('.')[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch { return null; }
}

export function loadToken(file = getPaths().token) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    if (process.platform !== 'win32' && (st.mode & 0o077)) fs.fchmodSync(fd, 0o600);
    const j = JSON.parse(fs.readFileSync(fd, 'utf8'));
    return j && typeof j.token === 'string' && j.token && j.apiBase === API_BASE && j.siteOrigin === SITE_ORIGIN && j.feishuClientId === FEISHU_CLIENT_ID ? j : null;
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError) return null;
    throw err;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

export function saveToken(token, file = getPaths().token) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), token, apiBase: API_BASE, siteOrigin: SITE_ORIGIN, feishuClientId: FEISHU_CLIENT_ID }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

export function tokenValid(token, minHoursLeft = 24) {
  const jwt = decodeJwt(token);
  if (!jwt || !jwt.exp) return true; // 非 JWT 交给 API 401 兜底
  return jwt.exp * 1000 - Date.now() > minHoursLeft * 3600 * 1000;
}

// ---------- 工时系统 API ----------
export async function api(method, apiPath, { token, data, query } = {}) {
  requireSiteConfig();
  let url = API_BASE + apiPath;
  if (query) {
    const qs = new URLSearchParams(
      Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')
    );
    url += (url.includes('?') ? '&' : '?') + qs;
  }
  const headers = {};
  if (token) headers.Authorization = token;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(url, {
    method,
    redirect: 'error',
    headers,
    body: data !== undefined ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: r.status, json };
}

// ---------- Chrome / CDP ----------
export function findChrome() {
  const env = process.env.WH_CHROME_BIN;
  const mac = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  ];
  const linux = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const win = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const candidates = [env, ...mac, ...linux, ...win].filter(Boolean);
  return candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}

export async function cdpHttp(p, method = 'GET') {
  const r = await fetch(CDP_BASE + p, { method, signal: AbortSignal.timeout(8000) });
  const txt = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${txt.slice(0, 200)}`);
  try { return JSON.parse(txt); } catch { return txt; }
}

export async function cdpAlive() {
  try { return (await cdpHttp('/json/version')).Browser !== undefined; } catch { return false; }
}

export async function listPages() {
  return (await cdpHttp('/json/list')).filter((t) => t.type === 'page');
}

export async function createPage(url) {
  return cdpHttp('/json/new?' + encodeURIComponent(url), 'PUT');
}

export class CDP {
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
          for (const h of this.handlers.get(msg.method) || []) { try { h(msg.params); } catch {} }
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
  async eval(expression, opts = {}) {
    const r = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, timeout: 30000, ...opts,
    });
    if (r && r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r && r.result ? r.result.value : undefined;
  }
  close() { try { this.ws.close(); } catch {} }
}

/** 反自动化检测（来自实践：伪装 UA、时区、webdriver） */
export async function applyStealth(page) {
  const tries = [
    () => page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 900, deviceScaleFactor: 2, mobile: false,
      screenWidth: 1600, screenHeight: 1000,
      screenOrientation: { type: 'landscapePrimary', angle: 90 },
    }),
    () => page.send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
      acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8',
      platform: 'MacIntel',
    }),
    () => page.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' }),
    () => page.send('Emulation.setFocusEmulationEnabled', { enabled: true }),
    () => page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator,'webdriver',{get:()=>false,configurable:true}); if(!window.chrome){window.chrome={runtime:{}};}`,
    }),
  ];
  for (const f of tries) { try { await f(); } catch {} }
}

/** 启动 headless Chrome（需要 CDP 时用），返回 { started, pid } */
export async function ensureChrome({ log = console.log } = {}) {
  if (await cdpAlive()) return { started: false, pid: null };
  const chrome = findChrome();
  if (!chrome) throw new Error('未找到 Chrome/Edge，请安装 Chrome 或设置环境变量 WH_CHROME_BIN 指向浏览器可执行文件');
  const { spawn } = await import('node:child_process');
  const p = getPaths();
  log('启动 headless Chrome（' + chrome + '）…');
  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--disable-software-rasterizer',
    '--disable-dev-shm-usage', '--use-mock-keychain', '--disable-crashpad', '--disable-breakpad',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${p.profile}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await cdpAlive()) return { started: true, pid: child.pid };
  }
  throw new Error('Chrome 启动超时');
}

export function killChrome(pid) {
  if (!pid) return;
  try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} }
}

// ---------- macOS 通知 ----------
export function notify(title, message) {
  if (process.platform !== 'darwin') return;
  try {
    execFileSync('osascript', ['-e', `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`], { stdio: 'ignore' });
  } catch {}
}
