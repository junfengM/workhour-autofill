import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const mock = path.join(root, 'tests/mock-fetch.mjs');
const values = {
  siteOrigin: 'https://timesheet.example.test',
  apiBase: 'https://api.example.test',
  feishuClientId: 'cli_EXAMPLE',
};

function setup(t, { config = true, token = true, site = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workhour-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filepath = (name) => path.join(dir, name);
  const write = (name, value, mode = 0o600) => fs.writeFileSync(filepath(name), JSON.stringify(value), { mode });
  if (site) write('site-config.json', values);
  if (token) write('token.json', { token: 'TEST_PLACEHOLDER_NOT_A_TOKEN', ...values }, 0o644);
  if (config) fs.copyFileSync(path.join(root, 'fill-config.example.json'), filepath('fill-config.json'));
  const run = (script, args = [], mode = '', extra = {}) => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', script + '.mjs'), ...args], {
      env: { ...process.env, TZ: 'America/Los_Angeles', WH_CHROME_BIN: process.execPath,
        WH_DATA_DIR: dir, WH_API_BASE: '', WH_SITE_ORIGIN: '', WH_FEISHU_CLIENT_ID: '',
        NODE_OPTIONS: '--import=' + mock, MOCK_MODE: mode, MOCK_POST_LOG: filepath('posts'), ...extra },
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.ifError(r.error);
    const begin = r.stdout.search(/^\{/m);
    return { ...r, json: begin >= 0 ? JSON.parse(r.stdout.slice(begin)) : null };
  };
  return { filepath, run, write, posts: () => fs.existsSync(filepath('posts')) };
}

test('false success is rejected; never retries an unverified submission in the same run', (t) => {
  const f = setup(t);
  const r = f.run('wh-fill', ['--date', '2025-12-01']);
  assert.equal(r.status, 1);
  assert.equal(r.json.ok, false);
  assert.deepEqual(r.json.submitted, []);
  assert.equal(r.json.results[0].verified, false);
  assert.equal(fs.readFileSync(f.filepath('posts'), 'utf8'), 'POST\n');
});

test('verified submission succeeds and history omits the request payload', (t) => {
  const f = setup(t);
  const r = f.run('wh-fill', ['--date', '2025-12-01'], 'verified');
  assert.equal(r.status, 0);
  assert.equal(r.json.results[0].verified, true);
  assert.doesNotMatch(fs.readFileSync(f.filepath('fill-records.json'), 'utf8'), /finance_project_id|remark/);
  assert.equal(fs.statSync(f.filepath('token.json')).mode & 0o777, 0o600);
});

test('dry-run never submits or writes history; weekdays follow the business date', (t) => {
  const f = setup(t);
  const r = f.run('wh-fill', ['--dry-run', '--date', '2025-12-01']);
  assert.equal(r.status, 0);
  assert.equal(r.json.results[0].action, 'would_submit');
  assert.doesNotMatch(r.stdout, /调休补班日/);
  assert.equal(f.posts(), false);
  assert.equal(fs.existsSync(f.filepath('fill-records.json')), false);
});

test('malformed status fails closed and holidays are skipped', (t) => {
  const f = setup(t);
  assert.equal(f.run('wh-fill', ['--dry-run', '--date', '2025-12-01'], 'malformed').status, 1);
  assert.equal(f.run('wh-fill', ['--date', '2025-12-01'], 'holiday').json.results[0].action, 'skip');
  assert.equal(f.posts(), false);
});

test('missing local config and unbound token fail without login or requests during dry-run', (t) => {
  const f = setup(t, { config: false, token: false });
  assert.equal(f.run('wh-api', ['me']).status, 1);
  assert.equal(f.run('wh-fill', ['--dry-run']).json.need_setup, true);
  fs.copyFileSync(path.join(root, 'fill-config.example.json'), f.filepath('fill-config.json'));
  f.write('token.json', { token: 'TEST_PLACEHOLDER_NOT_A_TOKEN' });
  assert.equal(f.run('wh-fill', ['--dry-run']).json.need_scan, true);
  assert.equal(f.posts(), false);
});

test('quickstart requires exact approval and passing preview before saving a rule', (t) => {
  const f = setup(t, { config: false });
  const args = ['--no-schedule'];
  const first = f.run('quickstart', args);
  assert.equal(first.status, 3, first.stderr);
  assert.equal(first.json.need_confirmation, true);
  assert.equal(fs.existsSync(f.filepath('fill-config.json')), false);
  assert.equal(f.run('quickstart', [...args, '--confirm-rule', 'wrong']).status, 3);
  assert.equal(f.run('quickstart', [...args, '--confirm-rule', first.json.confirmation], 'malformed').status, 1);
  assert.equal(fs.existsSync(f.filepath('fill-config.json')), false);
  const good = f.run('quickstart', [...args, '--confirm-rule', first.json.confirmation]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.equal(good.json.ok, true);
  assert.equal(fs.existsSync(f.filepath('fill-config.json')), true);
  assert.equal(f.posts(), false);
});

test('missing deployment is rejected before any request', (t) => {
  const f = setup(t, { site: false });
  const r = f.run('quickstart', ['--no-schedule']);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /site-config\.json/);
  assert.equal(f.posts(), false);
});
