#!/usr/bin/env node
// 工时系统 API 查询工具
// 用法:
//   node wh-api.mjs me
//   node wh-api.mjs projects
//   node wh-api.mjs types
//   node wh-api.mjs list --start 2026-12-01 --end 2026-12-04 [--page 1] [--page-size 50]
//   node wh-api.mjs daily --date 2026-12-04
//   node wh-api.mjs detail --date 2026-12-04
//   node wh-api.mjs calendar --year 2026 --month 12
//   node wh-api.mjs jwt
import fs from 'node:fs';
import { api, decodeJwt, getPaths, loadToken } from './lib.mjs';

const paths = getPaths();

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

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  const saved = loadToken(paths.token);
  if (!saved) {
    console.log(JSON.stringify({ ok: false, message: `未找到 token（${paths.token}），请先扫码登录（node scripts/wh-login.mjs）` }, null, 2));
    return 1;
  }
  const token = saved.token;
  const show = (r) => {
    console.log(JSON.stringify(r.json, null, 2));
    if (r.status !== 200) process.exitCode = 1;
  };
  switch (cmd) {
    case 'me': return show(await api('GET', '/user/me', { token }));
    case 'projects': return show(await api('GET', '/project/list', { token }));
    case 'types': return show(await api('GET', '/project/work_type/list', { token }));
    case 'list':
      return show(await api('GET', '/wh/list', {
        token,
        query: { page: args.page || 1, page_size: args['page-size'] || 50, start_date: args.start, end_date: args.end },
      }));
    case 'daily': return show(await api('GET', '/wh/daily_status', { token, query: { date: args.date } }));
    case 'detail': return show(await api('GET', '/wh/detail', { token, query: { date: args.date } }));
    case 'calendar': return show(await api('GET', '/wh/monthly/fill_status', { token, query: { year: args.year, month: args.month } }));
    case 'jwt': return console.log(JSON.stringify(decodeJwt(token), null, 2));
    case 'token-file': return console.log(paths.token);
    default:
      console.log('commands: me | projects | types | list --start --end | daily --date | detail --date | calendar --year --month | jwt | token-file');
      return 1;
  }
}

main().then((code) => { if (Number.isInteger(code)) process.exitCode = code; }).catch((e) => { console.error(e); process.exit(1); }).finally(() => {
  // 避免 fetch keep-alive 挂住进程
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});
