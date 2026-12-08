import fs from 'node:fs';

let submitted = false;
const detail = { finance_project_id: 123, tech_project_id: 456, work_type_id: 1, hours: 8 };
globalThis.fetch = async (url, opts) => {
  const u = new URL(url);
  if (u.origin !== 'https://api.example.test' || opts.redirect !== 'error') throw new Error('Unexpected network request');
  if (opts.headers.Authorization !== 'TEST_PLACEHOLDER_NOT_A_TOKEN') throw new Error('Missing test token');
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const p = u.pathname;
  if (p === '/wh/submit') {
    fs.appendFileSync(process.env.MOCK_POST_LOG, 'POST\n');
    submitted = true;
    return reply({ code: 0 });
  }
  if (p === '/wh/daily_status') {
    if (process.env.MOCK_MODE === 'malformed') return reply({ code: 99, data: null });
    if (process.env.MOCK_MODE === 'holiday') return reply({ data: { status: 0, required_hours: 0 } });
    return reply({ data: { required_hours: 8, status: submitted && process.env.MOCK_MODE === 'verified' ? 1 : 0 } });
  }
  if (p === '/user/me') return reply({ data: { id: 42 } });
  if (p === '/wh/list') return reply({ data: { list: [
    { user_id: 42, work_date: '2025-12-01' }, { user_id: 42, work_date: '2025-12-02' },
  ] } });
  if (p === '/wh/detail') return reply({ data: [detail] });
  if (p === '/project/list' || p === '/project/work_type/list') return reply({ data: [] });
  throw new Error('Unexpected fixture path');
};
