// `jobs.js list` shows 25 rows by default, with --limit N and --all, and a footer with the total.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-list-'));
const file = path.join(dir, 'jobs.json');
const preload = path.join(dir, 'preload.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

fs.writeFileSync(file, JSON.stringify(Array.from({ length: 30 }, (_, i) => ({
  jobId: `x:${i}`, board: 'x', nativeId: String(i), title: `T${i}`, company: 'C', location: 'L', status: 'new',
}))));
fs.writeFileSync(preload, `
  const fs = require('fs');
  require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
    () => ({ id: 't', paths: {}, argv: process.argv.slice(2) });
  require(${JSON.stringify(path.join(ROOT, 'scripts/lib/jobstore.js'))}).loadJobs =
    () => JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
`);

function list(...args) {
  const r = spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), 'list', ...args],
    { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const rows = r.stdout.split('\n').filter(l => /\| x:\d+/.test(l));
  const footer = r.stdout.trim().split('\n').pop();
  return { rows, footer };
}

test('default: 25 rows and a footer naming the total', () => {
  const { rows, footer } = list();
  assert.strictEqual(rows.length, 25);
  assert.strictEqual(footer, '25 of 30 job(s) shown (add --limit N or --all)');
});

test('--all shows every job', () => {
  const { rows, footer } = list('--all');
  assert.strictEqual(rows.length, 30);
  assert.strictEqual(footer, '30 job(s)');
});

test('--limit N shows N rows', () => {
  const { rows, footer } = list('--limit', '5');
  assert.strictEqual(rows.length, 5);
  assert.strictEqual(footer, '5 of 30 job(s) shown (add --limit N or --all)');
});

test('a filter with fewer matches than the limit shows them all', () => {
  const { rows, footer } = list('--limit', '40');
  assert.strictEqual(rows.length, 30);
  assert.strictEqual(footer, '30 job(s)');
});
