// Unit tests for scripts/lib/screening.js: --skip logic and commute preservation
// (posting-text-screening task 7.11). Validates: Requirements 9.5, 12.4-12.8
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PT = require('../scripts/lib/postingtext');
const S = require('../scripts/lib/jobstore');
const Screening = require('../scripts/lib/screening');
const clearance = require('../scripts/filters/clearance');

const FLAGGED_TEXT = 'Software Engineer. Candidates must hold an active TS/SCI clearance on day one.';
const CLEAR_TEXT = 'Software Engineer. Build web apps with Python and React on a friendly remote team.';
const COMMUTE = { mode: 'transit', minutes: 42, ok: true, legs: [{ from: 'A', to: 'B', mins: 42 }], checkedAt: '2026-01-02T03:04:05.000Z', note: null };

// Temp applicant dir with a small jobs.json; no profile on disk.
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'screening-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  const jobs = [
    { jobId: 'indeed:flagged1', board: 'indeed', title: 'Software Engineer', company: 'Acme', status: 'new', commute: COMMUTE },
    { jobId: 'indeed:clear1', board: 'indeed', title: 'Software Engineer', company: 'Beta', status: 'new' },
  ];
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs, null, 2));
  return { paths, jobs: JSON.parse(fs.readFileSync(paths.jobs, 'utf8')) };
}
const filters = [clearance];
const statusOnDisk = (paths, id) => JSON.parse(fs.readFileSync(paths.jobs, 'utf8')).find(j => j.jobId === id).status;

test('--skip marks only the flagged job as skipped (feed text)', () => {
  const { paths, jobs } = setup();
  try {
    PT.save(paths, jobs, 'indeed:flagged1', FLAGGED_TEXT, 'feed');
    PT.save(paths, jobs, 'indeed:clear1', CLEAR_TEXT, 'feed');
    for (const t of Screening.selectTargets(paths, jobs, filters, {})) Screening.screenJob(paths, jobs, t, filters, () => ({}));

    const targets = Screening.selectTargets(paths, jobs, filters, { all: true });
    const dry = Screening.applySkips(paths, jobs, targets, filters, { skip: false });
    assert.deepStrictEqual(dry.map(p => p.jobId), ['indeed:flagged1']);
    assert.strictEqual(statusOnDisk(paths, 'indeed:flagged1'), 'new');

    const picks = Screening.applySkips(paths, jobs, targets, filters, { skip: true });
    assert.deepStrictEqual(picks.map(p => p.jobId), ['indeed:flagged1']);
    assert.strictEqual(statusOnDisk(paths, 'indeed:flagged1'), 'skipped');
    assert.strictEqual(statusOnDisk(paths, 'indeed:clear1'), 'new');
  } finally { fs.rmSync(paths.dir, { recursive: true, force: true }); }
});

test('--skip never skips a flag on saved page text (pw-read, manual); selectHeld lists it', () => {
  for (const source of ['pw-read', 'manual']) {
    const { paths, jobs } = setup();
    try {
      // Card screen first (no text yet), then a visit saves the page text, then a card screen with --skip.
      const card = Screening.selectTargets(paths, jobs, filters, {});
      for (const t of card) Screening.screenJob(paths, jobs, t, filters, () => ({}));
      assert.notStrictEqual(jobs.find(j => j.jobId === 'indeed:flagged1').screen.clearance.verdict, 'flagged', 'card text alone does not flag');
      PT.save(paths, jobs, 'indeed:flagged1', FLAGGED_TEXT, source);

      const targets = Screening.selectTargets(paths, jobs, filters, {});
      assert.deepStrictEqual(targets.map(t => t.jobId), ['indeed:flagged1'], 'new text means a re-screen');
      for (const t of targets) Screening.screenJob(paths, jobs, t, filters, () => ({}));
      assert.strictEqual(jobs.find(j => j.jobId === 'indeed:flagged1').screen.clearance.verdict, 'flagged');

      assert.deepStrictEqual(Screening.applySkips(paths, jobs, targets, filters, { skip: true }), [], source);
      assert.strictEqual(S.statusOf(jobs.find(j => j.jobId === 'indeed:flagged1')), 'new', source);
      assert.deepStrictEqual(Screening.selectHeld(targets, ['clearance']).map(p => p.jobId), ['indeed:flagged1'], source);
    } finally { fs.rmSync(paths.dir, { recursive: true, force: true }); }
  }
});

test('a job with a commute object keeps it unchanged after a text save and a screening run', () => {
  const { paths, jobs } = setup();
  try {
    PT.save(paths, jobs, 'indeed:flagged1', FLAGGED_TEXT, 'manual');
    assert.deepStrictEqual(jobs.find(j => j.jobId === 'indeed:flagged1').commute, COMMUTE);

    for (const t of Screening.selectTargets(paths, jobs, filters, { all: true })) Screening.screenJob(paths, jobs, t, filters, () => ({}));
    Screening.applySkips(paths, jobs, Screening.selectTargets(paths, jobs, filters, { all: true }), filters, { skip: true });
    S.saveJobs(paths, jobs);

    assert.deepStrictEqual(jobs.find(j => j.jobId === 'indeed:flagged1').commute, COMMUTE);
    const disk = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
    assert.deepStrictEqual(disk.find(j => j.jobId === 'indeed:flagged1').commute, COMMUTE);
    assert.strictEqual(disk.find(j => j.jobId === 'indeed:clear1').commute, undefined);
  } finally { fs.rmSync(paths.dir, { recursive: true, force: true }); }
});
