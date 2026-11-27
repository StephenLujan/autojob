const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../scripts/lib/jobstore');
const SF = require('../scripts/lib/shortlistfile');
const { localDate } = require('../scripts/lib/applicant');

function tmpPaths(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-shortlist-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

const DATE = '2026-11-26';
const NOON = '2026-11-26T12:00:00';  // local time, so localDate() is DATE in any time zone
const street = (minutes, transfers, lines) => ({ mode: 'TRANSIT', reachable: true, minutes, transfers, lines, precision: 'street' });

function knownJobs() {
  return [
    { jobId: 'indeed:b2', board: 'indeed', title: 'Senior Software Engineer', company: 'Example Corp', salary: '$120k–$150k',
      workplace: 'remote', fitNote: 'Node and Linux; degree "or equivalent"', url: 'https://indeed.example/b2',
      status: 'shortlisted', shortlistDate: DATE, shortlistRank: 2 },
    { jobId: 'indeed:a1', board: 'indeed', title: 'Customer Service Associate', company: 'Example Co', salary: '$15–$19/hr',
      workplace: 'onsite', fitNote: 'Retail customer service | 3 years', url: 'https://indeed.example/a1',
      resolvedAddress: '36 Light St, Baltimore 21202', commute: street(20, 0, 'CityLink Blue'),
      status: 'shortlisted', shortlistDate: DATE, shortlistRank: 1 },
    { jobId: 'indeed:a1', board: 'indeed', title: 'Customer Service Associate', company: 'Example Co', status: 'shortlisted', shortlistDate: DATE, shortlistRank: 1 },
    { jobId: 'greenhouse:c3', board: 'greenhouse', title: 'Support Analyst', company: 'Feed Co', salary: '', workplace: 'hybrid',
      fitNote: 'Ticketing only, no on-call experience', url: 'https://boards.greenhouse.io/feedco/jobs/3',
      commute: street(45, 1, 'Light Rail → 22'), status: 'new' },
    { jobId: 'indeed:d4', board: 'indeed', title: 'Cook', company: 'Diner', status: 'new', workplace: 'onsite', fitNote: 'far', commute: { reachable: false, reason: 'over' } },
    { jobId: 'indeed:e5', board: 'indeed', title: 'Driver', company: 'Fleet', status: 'skipped', statusDate: NOON, statusNote: 'needs CDL' },
    { jobId: 'indeed:f6', board: 'indeed', title: 'Old', company: 'Gone', status: 'expired', statusDate: '2026-11-20T12:00:00' },
    { jobId: 'indeed:g7', board: 'indeed', title: 'Clerk', company: 'Office', status: 'shortlisted', shortlistDate: '2026-11-01' },
  ];
}

const EXPECTED = `# Job Shortlist: 2026-11-26 (jane-doe)
Boards: indeed, greenhouse. Commute rule: TRANSIT, ≤60 min, street-verified.
> Searched indeed for support titles in Baltimore; 40 listings, 12 addresses resolved.

## Shortlisted
| Status | # | Job | Company | Board | Workplace | Pay | Commute | Address | Fit | Link | jobId |
|---|---|---|---|---|---|---|---|---|---|---|---|
| shortlisted | 1 | **Customer Service Associate** | Example Co | indeed | onsite | $15–$19/hr | 20 min, 0 transfers, CityLink Blue | 36 Light St, Baltimore 21202 | Retail customer service \\| 3 years | [open](https://indeed.example/a1) | indeed:a1 |
| shortlisted | 2 | **Senior Software Engineer** | Example Corp | indeed | remote | $120k–$150k | n/a (remote) | n/a | Node and Linux; degree "or equivalent" | [open](https://indeed.example/b2) | indeed:b2 |

## Reachable but weak fit (not recommended)
| Job | Company | Board | Pay | Commute | Why flagged | Link |
|---|---|---|---|---|---|---|
| Support Analyst | Feed Co | greenhouse |  | 45 min, 1 transfer, Light Rail → 22 | Ticketing only, no on-call experience | [open](https://boards.greenhouse.io/feedco/jobs/3) |

## Dropped, with reasons
- Driver @ Fleet (indeed, indeed:e5): skipped, needs CDL
`;

test('render writes the known jobs in the job-search.md layout', () => {
  const jobs = knownJobs();
  const sel = SF.select(jobs, DATE);
  const boards = SF.boardList(['indeed'], [...sel.shortlisted, ...sel.weak, ...sel.dropped], id => id === 'greenhouse');
  const text = SF.render({ date: DATE, applicant: 'jane-doe', boards, rule: 'TRANSIT, ≤60 min',
    summary: 'Searched indeed for support titles in Baltimore; 40 listings, 12 addresses resolved.', jobs });
  assert.equal(text, EXPECTED);
});

test('empty sections say None and a commute rule of null says off', () => {
  const text = SF.render({ date: DATE, applicant: 'x', boards: [], rule: null, jobs: [] });
  assert.match(text, /Commute rule: off\./);
  assert.equal(text.match(/^None\.$/gm).length, 3);
});

test('write refuses an existing file without replace', t => {
  const p = tmpPaths(t);
  const opts = { date: DATE, applicant: 'jane-doe', boards: ['indeed'], rule: null, jobs: knownJobs() };
  const first = SF.write(p, opts);
  assert.equal(first.ok, true);
  assert.deepEqual(first.counts, { shortlisted: 2, weakFit: 1, dropped: 1 });
  fs.writeFileSync(first.file, 'hand edit\n');
  const again = SF.write(p, opts);
  assert.equal(again.ok, false);
  assert.match(again.error, /--replace/);
  assert.equal(fs.readFileSync(first.file, 'utf8'), 'hand edit\n');
  assert.equal(SF.write(p, opts, { replace: true }).ok, true);
  assert.notEqual(fs.readFileSync(first.file, 'utf8'), 'hand edit\n');
  assert.equal(SF.write(p, { ...opts, date: '26-11-2026' }).ok, false);
});

test('setStatus rewrites the Status cell of a written file (updateShortlistRow round trip)', t => {
  const p = tmpPaths(t);
  const today = localDate();
  const jobs = knownJobs().map(j => j.shortlistDate === DATE ? { ...j, shortlistDate: today } : j);
  S.writeJson(p.jobs, jobs);
  const w = SF.write(p, { date: today, applicant: 'jane-doe', boards: ['indeed'], rule: null, jobs });
  assert.equal(w.ok, true);
  const loaded = S.loadJobs(p);
  const r = S.setStatus(p, loaded, 'indeed:a1', 'applying:reached-ats');
  assert.equal(r.shortlistFile, w.file);
  let text = fs.readFileSync(w.file, 'utf8');
  assert.match(text, /^\| applying:reached-ats \| 1 \| \*\*Customer Service Associate\*\* .*\| indeed:a1 \|$/m);
  assert.match(text, /^\| shortlisted \| 2 \| .*\| indeed:b2 \|$/m);
  S.setStatus(p, loaded, 'indeed:b2', 'skipped', { note: 'changed mind' });
  text = fs.readFileSync(w.file, 'utf8');
  assert.match(text, new RegExp(`^\\| skipped ${today} \\| 2 \\| .*\\| indeed:b2 \\|$`, 'm'));
  // A re-render shows the same closed status with its date.
  const again = SF.render({ date: today, applicant: 'jane-doe', boards: ['indeed'], rule: null, jobs: S.loadJobs(p) });
  assert.match(again, new RegExp(`^\\| skipped ${today} \\| 2 \\| `, 'm'));
});

test('jobs.js shortlist-file writes the file, then refuses until --replace', t => {
  const { spawnSync } = require('child_process');
  const ROOT = path.resolve(__dirname, '..');
  const p = tmpPaths(t);
  S.writeJson(p.jobs, knownJobs());
  const preload = path.join(p.dir, 'preload.js');
  fs.writeFileSync(preload, `require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
    () => ({ id: 'jane-doe', profile: { search: { boards: ['indeed'] }, commute: { mode: 'OFF' } }, paths: ${JSON.stringify(p)}, argv: process.argv.slice(2) });`);
  const run = (...args) => spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), 'shortlist-file', ...args], { encoding: 'utf8' });
  const first = run('--date', DATE, '--summary', 'one line');
  assert.equal(first.status, 0, first.stderr);
  const r = JSON.parse(first.stdout);
  assert.equal(r.file, path.join(p.jobsDir, `shortlist-${DATE}.md`));
  const text = fs.readFileSync(r.file, 'utf8');
  assert.match(text, /^Boards: indeed, greenhouse\. Commute rule: off\.$/m);
  assert.match(text, /^> one line$/m);
  const second = run('--date', DATE);
  assert.notEqual(second.status, 0);
  assert.match(JSON.parse(second.stdout).error, /--replace/);
  assert.equal(run('--date', DATE, '--replace').status, 0);
});
