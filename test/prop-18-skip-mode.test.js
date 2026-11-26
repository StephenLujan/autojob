// Feature: posting-text-screening, Property 18: Skip mode changes status exactly for newly flagged jobs, once each
// Validates: Requirements 10.1, 10.2, 10.4, 10.5
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Screening = require('../scripts/lib/screening');
const S = require('../scripts/lib/jobstore');
const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const STATUSES = ['new', 'new', 'new', 'shortlisted', 'applied', 'skipped', 'expired', 'failed-abandoned'];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop18-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

// Stub filter: flags a job when its jobId is in `flagIds`, else clear or unverified. The quote is the job title.
function stubFilter(id, flagIds, otherVerdict) {
  return {
    id,
    classify({ job }) {
      if (flagIds.has(job.jobId)) return { verdict: 'flagged', evidence: [{ quote: job.title, reason: id }] };
      return { verdict: otherVerdict, evidence: [] };
    },
  };
}

function readLog(paths) {
  try { return JSON.parse(fs.readFileSync(paths.applyLog, 'utf8')); } catch { return []; }
}

test('Property 18: skip mode skips exactly newly flagged jobs, once each; no change without --skip', () => {
  for (let i = 0; i < ITER; i++) {
    const paths = setup();
    try {
      const nJobs = 1 + rnd(8);
      const jobs = [];
      const initial = new Map();
      for (let n = 0; n < nJobs; n++) {
        const jobId = `indeed:j${n}x${rnd(1e6)}`;
        const status = STATUSES[rnd(STATUSES.length)];
        initial.set(jobId, status);
        const copies = 1 + rnd(2); // twin records share a jobId
        for (let c = 0; c < copies; c++) {
          const rec = { jobId, board: 'indeed', title: `Title ${n} ${rnd(1000)}`, company: 'Co' };
          if (status !== 'new' || rnd(2)) rec.status = status;
          jobs.push(rec);
        }
        // twins must carry the same title so the quote verifies for each record
        const first = jobs.find(j => j.jobId === jobId);
        for (const j of jobs) if (j.jobId === jobId) j.title = first.title;
      }
      const ids = [...initial.keys()];
      const nFilters = 1 + rnd(4);
      const filters = [];
      const flaggedBy = new Map(ids.map(id => [id, 0]));
      for (let f = 0; f < nFilters; f++) {
        const flagIds = new Set(ids.filter(() => rnd(3) === 0));
        for (const id of flagIds) flaggedBy.set(id, flaggedBy.get(id) + 1);
        filters.push(stubFilter(`f${f}`, flagIds, rnd(2) ? 'clear' : 'unverified'));
      }
      for (const j of S.uniqueJobs(jobs)) Screening.screenJob(paths, jobs, j, filters);
      S.saveJobs(paths, jobs);
      const targets = jobs; // includes twin records and non-new jobs on purpose
      const snapshot = () => new Map(ids.map(id => [id, jobs.filter(j => j.jobId === id).map(j => S.statusOf(j))]));

      // Without --skip: nothing changes, nothing logged, flagged new jobs are reported.
      const before = snapshot();
      const dry = Screening.applySkips(paths, jobs, targets, filters, { skip: false });
      assert.deepStrictEqual(snapshot(), before);
      assert.strictEqual(readLog(paths).length, 0);
      const expectedSkipped = ids.filter(id => initial.get(id) === 'new' && flaggedBy.get(id) > 0);
      assert.deepStrictEqual(dry.map(p => p.jobId).sort(), [...expectedSkipped].sort());

      // With --skip: exactly those jobs become skipped, each logged once.
      const picks = Screening.applySkips(paths, jobs, targets, filters, { skip: true });
      assert.deepStrictEqual(picks.map(p => p.jobId).sort(), [...expectedSkipped].sort());
      for (const id of ids) {
        const now = jobs.filter(j => j.jobId === id).map(j => S.statusOf(j));
        const want = expectedSkipped.includes(id) ? 'skipped' : initial.get(id);
        assert.ok(now.every(s => s === want), `${id}: expected ${want}, got ${now}`);
      }
      const log = readLog(paths);
      assert.strictEqual(log.length, expectedSkipped.length);
      for (const id of expectedSkipped) {
        assert.strictEqual(log.filter(e => e.jobId === id && e.to === 'skipped').length, 1);
      }

      // Persisted on disk too, and a second run changes nothing.
      const onDisk = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
      for (const id of expectedSkipped) {
        assert.ok(onDisk.filter(j => j.jobId === id).every(j => j.status === 'skipped'));
      }
      const again = Screening.applySkips(paths, jobs, targets, filters, { skip: true });
      assert.strictEqual(again.length, 0);
      assert.strictEqual(readLog(paths).length, expectedSkipped.length);
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
