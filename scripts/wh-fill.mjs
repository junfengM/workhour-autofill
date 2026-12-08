#!/usr/bin/env node
// 工时自动填报（主脚本）
// 用法:
//   node wh-fill.mjs                    # 填今天（若需要），真实提交
//   node wh-fill.mjs --dry-run          # 只打印将提交的内容，不提交
//   node wh-fill.mjs --date 2026-12-04  # 指定日期
//   node wh-fill.mjs --lookback 10      # 补填过去 N 天漏掉的（不含今天）
//   node wh-fill.mjs --all-missing      # 扫本月+上个月所有待填日期（<=今天）
//   node wh-fill.mjs --renew            # 只做登录态续期
// 退出码: 0=正常 2=需要人工扫码登录 1=出错
import fs from 'node:fs';
import {
  api, api as apiFn, ensureDataDir, getPaths, loadConfig, makeLogger, notify, sleep,
  tokenValid, loadToken,
} from './lib.mjs';
import { ensureToken, interactiveLogin, loginStatusFile } from './login-lib.mjs';

const paths = getPaths();
const log = makeLogger(paths.log);

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));

// ---------- 日期工具 ----------
const TZ = 'Asia/Shanghai';
const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function todayStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function weekdayName(dateStr) {
  return WEEK_NAMES[new Date(dateStr + 'T12:00:00Z').getUTCDay()];
}
function isWeekendDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z').getUTCDay();
  return d === 0 || d === 6;
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- 单日填报 ----------
async function fillDate(token, date, cfg, { dryRun = false } = {}) {
  if (date > todayStr()) return { date, action: 'skip', message: '未来日期不填' };
  const st = await api('GET', '/wh/daily_status', { token, query: { date } });
  if (st.status === 401) return { date, action: 'need_reauth', message: 'token 失效' };
  if (st.status !== 200) return { date, action: 'error', message: `daily_status HTTP ${st.status}，未提交` };
  const info = st.json?.data;
  const required = Number(info?.required_hours);
  if ((st.json?.code != null && st.json.code !== 0) || !info || info.required_hours == null ||
      !Number.isFinite(required) || required < 0 || !Number.isInteger(info.status)) {
    return { date, action: 'error', message: '工时状态响应不完整，未提交' };
  }
  const wd = weekdayName(date);

  // 2) 周末/节假日不填：系统要求 0 小时即无需填写（周末、法定节假日由后端日历判定）
  if (required <= 0) {
    return { date, action: 'skip', message: `${date} ${wd} ${info.status_text || '无需填写'}（应填 0h，周末/节假日跳过）` };
  }

  // 3) 已提交 / 非待填状态
  if (info.status !== 0) {
    return { date, action: 'skip', message: `${date} ${wd} ${info.status_text || 'status=' + info.status}` };
  }

  // 4) 周末但要求填报 => 调休补班日
  if (isWeekendDate(date) && cfg.skipWeekends) {
    if (!cfg.fillMakeupWorkdays) {
      return { date, action: 'skip', message: `${date} ${wd} 周末不填（配置 skipWeekends=true）` };
    }
    log(`${date} ${wd} 系统仍要求填报 ${required}h，判定为「调休补班日」，正常填报`);
  }

  const sum = cfg.details.reduce((a, d) => a + Number(d.hours || 0), 0);
  if (sum !== required) return { date, action: 'error', message: `配置工时合计 ${sum} != 应填 ${required}` };

  const payload = {
    date,
    details: cfg.details.map((d) => ({
      finance_project_id: d.finance_project_id,
      tech_project_id: d.tech_project_id,
      work_type_id: d.work_type_id,
      hours: d.hours,
      remark: d.remark || '',
    })),
  };
  if (dryRun) return { date, action: 'would_submit', payload, status_text: info.status_text };

  const r = await api('POST', '/wh/submit', { token, data: payload });
  log('提交', date, '->', r.status);
  if (r.status === 200 && r.json && r.json.code === 0) {
    const chk = await api('GET', '/wh/daily_status', { token, query: { date } });
    const ok = chk.status === 200 && (chk.json?.code == null || chk.json.code === 0) && chk.json?.data?.status === 1;
    if (!ok) return { date, action: 'error', verified: false, message: '提交后未确认，请先检查服务端状态，不要盲目重试' };
    return { date, action: 'submitted', verified: true, payload };
  }
  if (r.status === 401) return { date, action: 'need_reauth', message: 'token 失效' };
  return { date, action: 'error', message: `submit HTTP ${r.status}，提交未确认` };
}

// ---------- 目标日期 ----------
function targetDates() {
  const today = todayStr();
  if (args.date) return [String(args.date)];
  if (args.lookback) {
    const n = Math.max(1, parseInt(args.lookback, 10) || 10);
    const dates = [];
    for (let i = n; i >= 1; i--) dates.push(addDays(today, -i));
    if (args['include-today'] === 'true') dates.push(today);
    return dates;
  }
  if (args['all-missing'] === 'true') {
    const dates = [];
    const now = new Date(today + 'T12:00:00Z');
    for (let k = 0; k <= 1; k++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1));
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      for (let day = 1; day <= last; day++) {
        const ds = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (ds <= today) dates.push(ds);
      }
    }
    return dates;
  }
  return [today];
}

// ---------- main ----------
async function main() {
  ensureDataDir();
  const dryRun = args['dry-run'] === 'true';
  if (args.config && !dryRun) throw new Error('--config 仅供试运行使用');
  const cfg = loadConfig(args.config || undefined);
  if (!cfg) {
    console.log(JSON.stringify({
      ok: false,
      need_setup: true,
      message: `未找到填报配置 ${paths.config}，请先运行 quickstart.mjs 或手动创建配置（参考 fill-config.example.json）`,
    }, null, 2));
    return 1;
  }

  if (cfg.details.some((d) => !d ||
      [d.finance_project_id, d.tech_project_id, d.work_type_id].some((id) => !Number.isSafeInteger(id) || id < 0) ||
      typeof d.hours !== 'number' || !Number.isFinite(d.hours) || d.hours <= 0)) {
    console.log(JSON.stringify({ ok: false, message: '规则中的项目、工作类型或工时不合法，未提交' }));
    return 1;
  }
  let saved = loadToken();
  let token = saved && tokenValid(saved.token, 24) ? saved.token : '';
  if (!token || args.renew === 'true') {
    if (dryRun) { console.log(JSON.stringify({ ok: false, need_scan: true, message: '请先重新登录；试运行不会启动浏览器或续期' })); return 2; }
    const r = await ensureToken({ log, force: args.renew === 'true' });
    if (!r.ok) {
      notify('工时自动填报：需要重新扫码', r.reason || '飞书登录态失效');
      console.log(JSON.stringify({ ok: false, need_scan: true, reason: r.reason, login_page: `node ${paths.dir}/../scripts/wh-login.mjs` }, null, 2));
      return 2;
    }
    token = r.token;
    if (args.renew === 'true' && !args.date && !args.lookback && args['all-missing'] !== 'true') {
      console.log(JSON.stringify({ ok: true, action: 'renewed' }, null, 2));
      return 0;
    }
  }

  const results = [];
  for (const date of targetDates()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('日期无效，应使用 YYYY-MM-DD');
    let r = await fillDate(token, date, cfg, { dryRun });
    if (r.action === 'need_reauth') {
      log('API 返回 401，尝试自动续期后重试', date);
      if (dryRun) { results.push(r); break; }
      const rr = await ensureToken({ log, force: true });
      if (!rr.ok) { results.push({ date, action: 'need_reauth', message: rr.reason }); break; }
      token = rr.token;
      r = await fillDate(token, date, cfg, { dryRun });
    }
    results.push(r);
    log(r.action, r.message || r.status_text || '');
    await sleep(300);
  }

  // 不把项目、备注或完整请求体留在本地运行历史。
  if (!dryRun) {
    let rec = [];
    try { rec = JSON.parse(fs.readFileSync(paths.records, 'utf8')); } catch {}
    if (!Array.isArray(rec)) rec = [];
    const summary = ({ date, action, verified }) => ({ date, action, verified });
    const clean = rec.slice(-99).map((row) => ({
      at: row?.at, results: Array.isArray(row?.results) ? row.results.map(summary) : [],
    }));
    try { fs.writeFileSync(paths.records, JSON.stringify([...clean,
      { at: new Date().toISOString(), results: results.map(summary) },
    ], null, 2) + '\n', { mode: 0o600 }); } catch {}
  }

  const needScan = results.some((r) => r.action === 'need_reauth');
  const errs = results.filter((r) => r.action === 'error');
  const submitted = results.filter((r) => r.action === 'submitted');
  if (needScan) notify('工时自动填报：需要重新扫码', '飞书登录态失效，请运行本技能的扫码登录流程');
  if (errs.length) notify('工时自动填报失败', errs.map((e) => `${e.date}: ${e.message}`).join('; '));
  console.log(JSON.stringify({
    ok: !needScan && !errs.length,
    dryRun,
    dataDir: paths.dir,
    submitted: submitted.map((x) => x.date),
    results,
  }, null, 2));
  if (needScan) return 2;
  if (errs.length) return 1;
  return 0;
}

main().then((code) => process.exit(code)).catch((e) => {
  log('FATAL', (e && e.stack) || String(e));
  notify('工时自动填报异常', String((e && e.message) || e));
  console.log(JSON.stringify({ ok: false, error: String((e && e.message) || e) }, null, 2));
  process.exit(1);
});
