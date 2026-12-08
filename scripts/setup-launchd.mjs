#!/usr/bin/env node
// 安装 / 更新 / 卸载 macOS 定时任务（LaunchAgent）
// 用法:
//   node scripts/setup-launchd.mjs                     # 安装（默认每天 18:35 填报 + 次日 10:05 补填）
//   node scripts/setup-launchd.mjs --time 09:00        # 自定义每日填报时间
//   node scripts/setup-launchd.mjs --uninstall         # 卸载
//   node scripts/setup-launchd.mjs --remove-label com.example.old-label   # 顺手清理旧 label
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SKILL_DIR, ensureDataDir, getPaths, loadConfig, requireSiteConfig } from './lib.mjs';

const LABEL_DAILY = 'com.dsh.workhour-autofill.daily';
const LABEL_CATCHUP = 'com.dsh.workhour-autofill.catchup';
const LA_DIR = path.join(os.homedir(), 'Library', 'LaunchAgents');
const FILL_SCRIPT = path.join(SKILL_DIR, 'scripts', 'wh-fill.mjs');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : 'true';
  }
}
const uid = process.getuid();

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function run(cmd, argv) {
  try {
    return execFileSync(cmd, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return (e.stdout || '') + (e.stderr || '') || String(e.message || e);
  }
}

function writePlist({ label, hour, minute, extraArgs }) {
  const paths = getPaths();
  const argsXml = [process.execPath, FILL_SCRIPT, ...extraArgs]
    .map((a) => `    <string>${esc(a)}</string>`)
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${esc(label)}</string>
  <key>ProgramArguments</key>
  <array>
${argsXml}
  </array>
  <key>WorkingDirectory</key><string>${esc(paths.dir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>WH_DATA_DIR</key><string>${esc(paths.dir)}</string>
${['WH_SITE_ORIGIN', 'WH_API_BASE', 'WH_FEISHU_CLIENT_ID'].filter((k) => process.env[k])
      .map((k) => '    <key>' + k + '</key><string>' + esc(process.env[k]) + '</string>').join('\n')}
    <key>NODE_USE_ENV_PROXY</key><string>0</string>
    <key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin</string>
  </dict>
  <key>StartCalendarInterval</key>
  <array>
    <dict>
      <key>Hour</key><integer>${hour}</integer>
      <key>Minute</key><integer>${minute}</integer>
    </dict>
  </array>
  <key>StandardErrorPath</key><string>${esc(paths.errLog)}</string>
  <key>RunAtLoad</key><false/>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`;
  const file = path.join(LA_DIR, label + '.plist');
  fs.writeFileSync(file, xml);
  return file;
}

function bootout(label) {
  return run('launchctl', ['bootout', `gui/${uid}/${label}`]);
}

function bootstrap(file) {
  return execFileSync('launchctl', ['bootstrap', `gui/${uid}`, file], { stdio: ['ignore', 'pipe', 'pipe'] });
}

function printStatus(label) {
  const out = run('launchctl', ['print', `gui/${uid}/${label}`]);
  const state = (out.match(/state = (\w+)/) || [])[1] || 'unknown';
  const runs = (out.match(/runs = (\d+)/) || [])[1] || '0';
  return { label, state, runs };
}

function main() {
  if (process.platform !== 'darwin') {
    console.log(JSON.stringify({
      ok: false,
      message: '当前系统不是 macOS，自动定时任务暂只支持 macOS。可手动把 `node scripts/wh-fill.mjs` 加到 cron / 计划任务。',
    }, null, 2));
    process.exit(1);
  }
  ensureDataDir();
  const paths = getPaths();

  const legacy = String(args['remove-label'] || '').split(',').map((s) => s.trim()).filter(Boolean);

  if (args.uninstall === 'true') {
    for (const label of [LABEL_DAILY, LABEL_CATCHUP, ...legacy]) {
      bootout(label);
      try { fs.rmSync(path.join(LA_DIR, label + '.plist'), { force: true }); } catch {}
    }
    console.log(JSON.stringify({ ok: true, action: 'uninstalled', labels: [LABEL_DAILY, LABEL_CATCHUP, ...legacy] }, null, 2));
    return;
  }

  requireSiteConfig();
  const cfg = loadConfig(paths.config);
  if (!cfg) throw new Error('未找到已确认的填报配置，不能启用定时任务');
  const sched = cfg ? cfg.schedule : undefined;
  let hour = 18, minute = 35, catchupHour = 10, catchupMinute = 5, lookback = 10;
  if (sched) {
    hour = sched.hour ?? hour; minute = sched.minute ?? minute;
    catchupHour = sched.catchupHour ?? catchupHour; catchupMinute = sched.catchupMinute ?? catchupMinute;
    lookback = sched.catchupLookback ?? lookback;
  }
  if (args.time && /^\d{1,2}:\d{2}$/.test(args.time)) {
    const [h, m] = args.time.split(':').map(Number);
    hour = h; minute = m;
  }
  if (args['catchup-time'] && /^\d{1,2}:\d{2}$/.test(args['catchup-time'])) {
    const [h, m] = args['catchup-time'].split(':').map(Number);
    catchupHour = h; catchupMinute = m;
  }
  if (args.lookback) lookback = parseInt(args.lookback, 10) || lookback;

  fs.mkdirSync(LA_DIR, { recursive: true });
  const installed = [];

  // 清理旧 label
  for (const label of legacy) {
    bootout(label);
    try { fs.rmSync(path.join(LA_DIR, label + '.plist'), { force: true }); } catch {}
    installed.push({ label, action: 'removed_legacy' });
  }

  let dailyFile, catchupFile;
  const started = [];
  try {
    dailyFile = writePlist({ label: LABEL_DAILY, hour, minute, extraArgs: [] });
    catchupFile = writePlist({ label: LABEL_CATCHUP, hour: catchupHour, minute: catchupMinute,
      extraArgs: ['--lookback', String(lookback)] });
    bootout(LABEL_DAILY);
    bootstrap(dailyFile);
    started.push(LABEL_DAILY);
    bootout(LABEL_CATCHUP);
    bootstrap(catchupFile);
    started.push(LABEL_CATCHUP);
  } catch (err) {
    for (const label of started) bootout(label);
    throw err;
  }

  const pad = (n) => String(n).padStart(2, '0');
  console.log(JSON.stringify({
    ok: true,
    action: 'installed',
    dataDir: paths.dir,
    node: process.execPath,
    skillDir: SKILL_DIR,
    jobs: [
      { label: LABEL_DAILY, time: `${pad(hour)}:${pad(minute)}`, args: '填当天' },
      { label: LABEL_CATCHUP, time: `${pad(catchupHour)}:${pad(catchupMinute)}`, args: `--lookback ${lookback}（补漏，不含当天）` },
    ],
    status: [printStatus(LABEL_DAILY), printStatus(LABEL_CATCHUP)],
    plists: [dailyFile, catchupFile],
    note: '如果 DSH 沙箱限制写入 ~/Library/LaunchAgents，请申请 danger-full-access 后重试',
  }, null, 2));
}

main();
