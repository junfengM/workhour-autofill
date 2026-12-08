#!/usr/bin/env node
// 生成单文件自解压安装器 workhour-autofill-install.mjs（内含技能全部文件）
// 用法: node gen-installer.mjs <skill-dir> <out-file>
import fs from 'node:fs';
import path from 'node:path';

const skillDir = path.resolve(process.argv[2]);
const outFile = path.resolve(process.argv[3]);

function walk(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (name === '.DS_Store') continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) out.push(...walk(p, base));
    else if (st.isFile()) out.push({ rel: path.relative(base, p), abs: p, size: st.size });
  }
  return out;
}

const files = walk(skillDir).map((f) => ({
  path: f.rel,
  mode: f.rel.endsWith('.mjs') || f.rel.endsWith('.sh') ? 0o755 : 0o644,
  b64: fs.readFileSync(f.abs).toString('base64'),
}));

const { version } = JSON.parse(fs.readFileSync(path.join(skillDir, 'meta.json'), 'utf8'));
const payload = JSON.stringify({ version, files });

const code = `#!/usr/bin/env node
// 工时自动填报技能 - 单文件安装器（自解压）
//
// 用法：
//   node workhour-autofill-install.mjs                    # 安装到 ~/.agent-skills/workhour-autofill
//   node workhour-autofill-install.mjs --skills-dir DIR   # 安装到 DIR/workhour-autofill
//   node workhour-autofill-install.mjs --dir /abs/target  # 直接指定最终目录
//   node workhour-autofill-install.mjs --dry-run          # 只打印将写入的文件
//
// 安装完成后按输出提示运行 quickstart（首次需要手机飞书扫码一次）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PAYLOAD = ${payload};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    out[k] = v;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const skillsDir = args['skills-dir'] ? path.resolve(args['skills-dir']) : path.join(os.homedir(), '.agent-skills');
const dest = args.dir ? path.resolve(args.dir) : path.join(skillsDir, 'workhour-autofill');
const dryRun = args['dry-run'] === 'true';

const lines = [];
for (const f of PAYLOAD.files) {
  const target = path.join(dest, f.path);
  lines.push(target);
  if (dryRun) continue;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.from(f.b64, 'base64'));
  try { fs.chmodSync(target, f.mode); } catch {}
}

if (dryRun) {
  console.log(JSON.stringify({ ok: true, dryRun: true, skills_dir: skillsDir, dest, files: lines }, null, 2));
  process.exit(0);
}

console.log(JSON.stringify({
  ok: true,
  installed_at: dest,
  version: PAYLOAD.version,
  files: PAYLOAD.files.length,
  next_steps: [
    'cd "' + dest + '"',
    'NODE_USE_ENV_PROXY=0 node scripts/quickstart.mjs   # 后台运行，首次需要用户手机飞书扫码',
    '然后读取 ~/.workhour-autofill/login-status.json 并把 http://127.0.0.1:8799/ 发给用户扫码',
    '完整说明见 ' + path.join(dest, 'AGENT_SETUP.md') + '（任何 AI 助手都能按它完成配置，不依赖 DSH）',
  ],
  note: '数据目录 ~/.workhour-autofill/（token/配置/日志/Chrome 登录态）。' +
    '自动定时任务仅 macOS 支持；如遇沙箱权限拦截，请申请更高权限或用 WH_DATA_DIR 指向可写目录。',
}, null, 2));
`;

fs.writeFileSync(outFile, code);
fs.chmodSync(outFile, 0o755);
console.log(`generated ${outFile} (${(code.length / 1024).toFixed(1)} KB, ${files.length} files)`);
