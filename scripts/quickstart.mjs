#!/usr/bin/env node
// 一键初始化：检查环境 → 扫码登录 → 按「当前用户自己的历史工时」识别填报规则 → 写配置 → 试运行 → 安装每日定时任务
// 注意：填报规则是**每个人自己的**（项目/工作类型/工时/备注都可能不同），本脚本只识别当前登录用户的历史习惯，
//       不会使用任何别人的或写死的项目。
// 用法:
//   node scripts/quickstart.mjs                 # 完整初始化（会弹扫码页，需要用户手机飞书扫码）
//   node scripts/quickstart.mjs --no-schedule   # 只初始化，不装定时任务
//   node scripts/quickstart.mjs --time 18:35    # 自定义每天填报时间
//   node scripts/quickstart.mjs --force-rule    # 重新识别填报规则（覆盖现有配置）
//   node scripts/quickstart.mjs --skip-login    # 已有 token 时跳过登录（调试用）
//   node scripts/quickstart.mjs --rule "finance_id,tech_id,work_type_id,hours[,remark]"
//                                               # 直接指定规则（历史不统一/没有历史时用）
// 退出码: 0=成功 2=需要扫码登录 3=填报规则无法自动确定(需人工确认) 1=出错
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  SKILL_DIR, api, ensureDataDir, findChrome, getPaths, loadConfig, loadToken, makeLogger,
  saveConfig, tokenValid, requireSiteConfig, SITE_ORIGIN, API_BASE, FEISHU_CLIENT_ID,
} from './lib.mjs';
import { interactiveLogin, silentRenew } from './login-lib.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : 'true';
  }
}

const paths = getPaths();
const log = makeLogger(paths.log);
const out = (obj) => console.log(JSON.stringify(obj, null, 2));

const TZ = 'Asia/Shanghai';
const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (dateStr, n) => {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const sumHours = (details) => details.reduce((a, d) => a + Number(d.hours || 0), 0);
const keyOf = (details) => JSON.stringify(details.map((x) => [x.finance_project_id, x.tech_project_id, x.work_type_id, x.hours]));

function normalize(items) {
  return items.map((it) => ({
    finance_project_id: it.finance_project_id,
    tech_project_id: it.tech_project_id,
    work_type_id: it.work_type_id,
    hours: it.hours,
    remark: '',
  }));
}

// ---------- 规则识别（只看当前用户自己的历史） ----------
async function detectRule(token) {
  const today = todayStr();
  const start = addDays(today, -(Number(args.days) || 60));
  const me = await api('GET', '/user/me', { token });
  const myId = me.json?.data?.id;
  if (me.status !== 200 || myId == null) throw new Error('未确认当前账号身份，停止读取历史规则');
  const listRes = await api('GET', '/wh/list', { token, query: { start_date: start, end_date: today, page: 1, page_size: 200 } });
  if (listRes.status !== 200) return { ok: false, reason: '读取历史工时失败: HTTP ' + listRes.status };
  const list = (listRes.json.data && listRes.json.data.list) || [];
  const myDates = [...new Set(list.filter((x) => x.user_id != null && String(x.user_id) === String(myId)).map((x) => x.work_date))]
    .sort()
    .reverse()
    .slice(0, 12);

  // 项目/工作类型名称表（方便用户确认）
  const [projRes, typeRes] = await Promise.all([
    api('GET', '/project/list', { token }),
    api('GET', '/project/work_type/list', { token }),
  ]);
  const techNames = new Map(((projRes.json && projRes.json.data) || []).map((p) => [p.id, p.name]));
  const typeNames = new Map(((typeRes.json && typeRes.json.data) || []).map((t) => [t.id, t.name]));
  const decorate = (details) => details.map((d) => ({
    ...d,
    tech_project_name: techNames.get(d.tech_project_id) || ('#' + d.tech_project_id),
    work_type_name: typeNames.get(d.work_type_id) || ('#' + d.work_type_id),
  }));

  const st = await api('GET', '/wh/daily_status', { token, query: { date: today } });
  const required = Number(st.json?.data?.required_hours || 0);

  if (!myDates.length) {
    return {
      ok: false,
      reason: '当前账号还没有历史工时记录，无法自动识别填报规则',
      required,
      projects: ((projRes.json && projRes.json.data) || []).map((p) => ({ tech_project_id: p.id, finance_project_id: p.finance_project_id, name: p.name })),
      work_types: ((typeRes.json && typeRes.json.data) || []).map((t) => ({ work_type_id: t.id, name: t.name })),
    };
  }

  // 逐日拉明细，统计「填报组合」
  const patterns = new Map(); // key -> { count, details, lastDate }
  const recent = []; // 按日期倒序
  let dayCount = 0;
  for (const date of myDates) {
    const d = await api('GET', '/wh/detail', { token, query: { date } });
    const items = (d.json && d.json.data) || [];
    if (!items.length) continue;
    dayCount++;
    const details = normalize(items);
    const key = keyOf(details);
    const cur = patterns.get(key) || { count: 0, details };
    cur.count++;
    cur.lastDate = date;
    cur.details = details; // 同一 key 内容等价，保留一份
    patterns.set(key, cur);
    recent.push({ date, key, details });
  }
  if (!dayCount) {
    return { ok: false, reason: '历史记录里没有工时明细，无法自动识别', required };
  }
  const ranked = [...patterns.entries()]
    .map(([key, v]) => ({ key, ...v, decorated: decorate(v.details) }))
    .sort((a, b) => (b.lastDate > a.lastDate ? 1 : b.lastDate < a.lastDate ? -1 : b.count - a.count));
  const byCount = [...ranked].sort((a, b) => b.count - a.count);

  // 最近连续几天是否完全一致（应对「最近换了项目」的情况）
  let recentStable = null;
  const recentN = Math.min(3, recent.length);
  if (recentN >= 1) {
    const firstKey = recent[0].key;
    const sameCount = recent.slice(0, recentN).filter((x) => x.key === firstKey).length;
    if (sameCount === recentN && recentN >= 2) {
      recentStable = { details: recent[0].details, days: recentN, decorated: decorate(recent[0].details) };
    } else if (recent.length === 1) {
      recentStable = { details: recent[0].details, days: 1, decorated: decorate(recent[0].details) };
    }
  }

  const top = byCount[0];
  return {
    ok: true,
    myId,
    required,
    dayCount,
    dates: myDates,
    ranked: ranked.map((r) => ({ key: r.key, count: r.count, lastDate: r.lastDate, details: r.decorated })),
    top: top ? { count: top.count, details: top.decorated } : null,
    ratio: top ? top.count / dayCount : 0,
    recentStable,
    recent: recent.slice(0, 5).map((r) => ({ date: r.date, details: decorate(r.details) })),
  };
}

// ---------- 应用规则 ----------
function defaultSchedule(existing) {
  return (existing && existing.schedule) || { hour: 18, minute: 35, catchupHour: 10, catchupMinute: 5, catchupLookback: 10 };
}

function decorateSaved(details, detected) {
  const byKey = new Map((detected.ranked || []).map((r) => [JSON.stringify(r.details.map((d) => [d.finance_project_id, d.tech_project_id, d.work_type_id, d.hours])), r.details]));
  // 与 ranked 的 key 对不上时，用最近一天的名字映射兜底
  const fallback = detected.recent?.[0]?.details || [];
  return details.map((d) => {
    const hit = fallback.find((r) => r.finance_project_id === d.finance_project_id && r.tech_project_id === d.tech_project_id && r.work_type_id === d.work_type_id);
    return { ...d, tech_project_name: hit?.tech_project_name, work_type_name: hit?.work_type_name };
  });
}

async function applyRule(detected, { force = false } = {}) {
  const existing = loadConfig(paths.config);
  if (existing && !force && !args.rule) {
    return { source: 'existing', details: existing.details, schedule: existing.schedule };
  }

  // 显式指定：--rule "finance_id,tech_id,work_type_id,hours[,remark]"
  if (args.rule) {
    const parts = String(args.rule).split(',').map((x) => x.trim());
    const [finance, tech, type, hours, remark] = parts;
    const detail = {
      finance_project_id: Number(finance),
      tech_project_id: Number(tech),
      work_type_id: Number(type),
      hours: Number(hours || 8),
      remark: remark || '',
    };
    if ([detail.finance_project_id, detail.tech_project_id, detail.work_type_id, detail.hours].some((x) => !Number.isFinite(x))) {
      return { source: 'needs_choice', candidates: [], message: '--rule 参数格式应为 finance_id,tech_id,work_type_id,hours[,remark]' };
    }
    return { source: 'explicit', details: decorateSaved([detail], detected), schedule: defaultSchedule(existing) };
  }

  if (!detected.ok) {
    return {
      source: 'needs_choice',
      no_history: true,
      projects: detected.projects || [],
      work_types: detected.work_types || [],
      message: detected.reason + '。请让用户从下面列表里选择项目/工作类型/工时，再用 --rule "finance_id,tech_id,work_type_id,hours" 重跑。',
    };
  }

  const required = detected.required;
  const candidates = [detected.top, detected.recentStable && { details: detected.recentStable.decorated, count: detected.recentStable.days, lastDate: '最近连续' }]
    .filter(Boolean);

  // 候选1：最近连续几天完全一致（优先，适应最近换项目）
  if (detected.recentStable) {
    const details = detected.recentStable.details;
    const s = sumHours(details);
    if (!required || s === required) {
      return {
        source: 'recent',
        details: detected.recentStable.decorated,
        schedule: defaultSchedule(existing),
        reason: `最近连续 ${detected.recentStable.days} 天的填报完全一致`,
      };
    }
  }

  // 候选2：近 12 个有记录的工作日里占比 >= 60% 的组合
  if (detected.top && detected.top.count >= 3 && detected.ratio >= 0.6) {
    const details = detected.top.details;
    const s = sumHours(details);
    if (!required || s === required) {
      return {
        source: 'detected',
        details: details,
        schedule: defaultSchedule(existing),
        reason: `近 ${detected.dayCount} 个有记录的工作日中有 ${detected.top.count} 天是同一组合（${Math.round(detected.ratio * 100)}%）`,
      };
    }
  }

  return {
    source: 'needs_choice',
    candidates,
    required_hours: required,
    ranked: detected.ranked.slice(0, 5),
    message: required
      ? `识别到的填报组合与系统当前应填工时（${required}h）不一致，或历史不统一，需要用户确认用哪一组`
      : '历史填报规则不统一，需要用户确认用哪一组',
  };
}

// ---------- 主流程 ----------
async function main() {
  ensureDataDir();
  requireSiteConfig();
  const steps = [];

  // 1) 环境检查
  const chrome = findChrome();
  steps.push({ step: 'env', node: process.execPath, chrome: chrome || null, platform: process.platform });
  if (!chrome) {
    out({ ok: false, need_browser: true, message: '未找到 Chrome/Edge。请安装 Google Chrome，或设置环境变量 WH_CHROME_BIN 指向浏览器可执行文件。' });
    return 1;
  }

  // 2) 登录 / 续期
  let token = '';
  const saved = loadToken(paths.token);
  if (saved && tokenValid(saved.token, 24)) {
    token = saved.token;
    steps.push({ step: 'login', action: 'already_logged_in' });
  } else if (saved && args['skip-login'] === 'true') {
    token = saved.token;
    steps.push({ step: 'login', action: 'reuse_expiring_token' });
  } else if (saved && args['silent-only'] !== 'true') {
    steps.push({ step: 'login', action: 'silent_renew' });
    const r = await silentRenew({ log });
    if (!r.ok) {
      steps[steps.length - 1] = { step: 'login', action: 'need_scan', reason: r.reason };
      const r2 = await runScan(interactiveLogin);
      if (!r2.ok) return 2;
      token = r2.token;
    } else token = r.token;
  } else {
    const r2 = await runScan(interactiveLogin);
    if (!r2.ok) return 2;
    token = r2.token;
  }

  // 3) 只识别本人规则，等用户确认后再启用
  const detected = await detectRule(token);
  const rule = await applyRule(detected, { force: args['force-rule'] === 'true' });
  steps.push({ step: 'rule', ...rule });
  if (rule.source === 'needs_choice') {
    out({
      ok: false,
      need_rule_choice: true,
      required_hours: rule.required_hours,
      candidates: rule.candidates || [],
      ranked: rule.ranked || [],
      projects: rule.projects || [],
      work_types: rule.work_types || [],
      message: rule.message + '。可用 --rule 参数直接指定，或修改 fill-config.json 后重跑。',
      hint: '示例：node scripts/quickstart.mjs --force-rule --rule "6,15,1,8"',
    });
    return 3;
  }

  const existing = loadConfig(paths.config);
  const details = rule.details.map(({ finance_project_id, tech_project_id, work_type_id, hours, remark }) =>
    ({ finance_project_id, tech_project_id, work_type_id, hours, remark: remark || '' }));
  const candidate = { ...(existing || {}), details, schedule: rule.schedule };
  const digest = createHash('sha256').update(JSON.stringify([SITE_ORIGIN, API_BASE, FEISHU_CLIENT_ID, candidate])).digest('hex').slice(0, 16);
  if (args['confirm-rule'] !== digest) {
    out({ ok: false, need_confirmation: true, details: rule.details, confirmation: digest,
      message: '核对项目、工时和补填范围后，由本人确认。保留本次参数并加 --confirm-rule ' + digest + ' 重跑。未保存建议或启用定时任务。' });
    return 3;
  }

  // 4) 先用临时规则做只读试跑；失败绝不覆盖原规则或安装定时任务。
  const stage = fs.mkdtempSync(path.join(paths.dir, '.rule-preview-'));
  let dry;
  try {
    const stagedConfig = path.join(stage, 'fill-config.json');
    saveConfig(candidate, stagedConfig);
    const stdout = execFileSync(process.execPath, [path.join(SKILL_DIR, 'scripts', 'wh-fill.mjs'),
      '--dry-run', '--config', stagedConfig, '--lookback', '2', '--include-today'], {
      encoding: 'utf8', timeout: 120000, env: { ...process.env, WH_DATA_DIR: paths.dir },
    });
    const start = stdout.search(/^\{$/m);
    dry = JSON.parse(stdout.slice(start));
    if (!dry.ok || !Array.isArray(dry.results) || !dry.results.length) throw new Error('缺少成功试跑结果');
  } catch {
    out({ ok: false, step: 'dry_run', message: '试跑失败。未保存新规则或启用定时任务；请核对工时配置和接口状态。' });
    return 1;
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  saveConfig(candidate, paths.config);
  steps.push({ step: 'dry_run', summary: dry.results.map((r) => r.date + ':' + r.action) });

  // 5) 安装定时任务
  let schedule = null;
  if (args['no-schedule'] !== 'true') {
    try {
      const scheduleArgs = [path.join(SKILL_DIR, 'scripts', 'setup-launchd.mjs')];
      if (args.time) scheduleArgs.push('--time', args.time);
      const stdout = execFileSync(process.execPath, scheduleArgs, {
        encoding: 'utf8', timeout: 60000, env: { ...process.env, WH_DATA_DIR: paths.dir },
      });
      const m = stdout.match(/\{[\s\S]*\}/);
      schedule = m ? JSON.parse(m[0]) : { raw: stdout.slice(-500) };
    } catch (e) {
      out({ ok: false, step: 'schedule', message: '规则已保存，但未确认定时任务安装成功。请检查 launchctl 状态。' });
      return 1;
    }
  }
  steps.push({ step: 'schedule', ...(schedule || { skipped: true }) });

  out({
    ok: true,
    data_dir: paths.dir,
    config_file: paths.config,
    token_file: paths.token,
    rule: {
      source: rule.source,
      reason: rule.reason || (rule.source === 'existing' ? '沿用已有配置' : ''),
      details: rule.details,
      hint: '以上规则来自当前账号自己的历史工时；请向用户确认项目/工作类型/工时是否正确，不对可用 --force-rule --rule 修正',
    },
    steps,
    next: [
      args['no-schedule'] === 'true'
        ? '未安装定时任务（--no-schedule）；可运行 node scripts/setup-launchd.mjs 安装'
        : '定时任务已安装：每天自动填工时（周末/节假日自动跳过）',
      `日志：${paths.log}`,
      '手动补填：node scripts/wh-fill.mjs --lookback 10',
      '查看状态：node scripts/wh-api.mjs daily --date ' + todayStr(),
    ],
  });
  return 0;
}

async function runScan(fn) {
  log('开始交互式扫码登录…');
  const r = await fn({ log });
  return r;
}

main().then((code) => process.exit(code)).catch((e) => {
  log('QUICKSTART FATAL', (e && e.stack) || String(e));
  out({ ok: false, error: String((e && e.message) || e) });
  process.exit(1);
});
