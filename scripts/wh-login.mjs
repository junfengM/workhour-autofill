#!/usr/bin/env node
// 交互式扫码登录：起实时二维码网页，手机扫码后自动保存 token
// 用法: node scripts/wh-login.mjs [--port 8799] [--timeout 600000]
import fs from 'node:fs';
import { getPaths, makeLogger, ensureDataDir } from './lib.mjs';
import { interactiveLogin } from './login-lib.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : 'true';
  }
}

ensureDataDir();
const paths = getPaths();
const log = makeLogger(paths.loginLog);

const port = Number(args.port || process.env.WH_QR_PORT || 8799);
const timeoutMs = Number(args.timeout || 600000);

interactiveLogin({ port, timeoutMs, log })
  .then((r) => {
    if (r.ok) {
      console.log(JSON.stringify({ ok: true, token_saved: paths.token }, null, 2));
      process.exit(0);
    }
    console.log(JSON.stringify({ ok: false, reason: r.reason }, null, 2));
    process.exit(2);
  })
  .catch((e) => {
    log('FATAL', (e && e.stack) || String(e));
    console.log(JSON.stringify({ ok: false, error: String((e && e.message) || e) }, null, 2));
    process.exit(1);
  });
