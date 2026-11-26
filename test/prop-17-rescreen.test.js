// Feature: posting-text-screening, Property 17: Jobs are re-screened exactly when their scope or text has moved on
// **Validates: Requirements 8.6, 8.7, 9.4**
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PT = require('../scripts/lib/postingtext');
const { selectTargets, needsRescreen, screenJob } = require('../scripts/lib/screening');

const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];
const WORDS = ['software', 'engineer', 'remote', 'team', 'build', 'data', 'Acme', 'cloud', 'support', 'python'];
const randText = () => Array.from({ length: 3 + rnd(20) }, () => pick(WORDS)).join(' ') + ' #' + rnd(1e9);

function makeFilter(id) {
  return { id, name: id, classify: () => ({ verdict: 'clear', evidence: [] }) };
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop17-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  return { dir, paths };
}

test('Property 17: re-screened exactly when entry is old-format or its hash differs from the current text hash', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const { dir, paths } = setup();
    try {
      const filters = [makeFilter('f1'), makeFilter('f2')];
      const jobs = [];
      const expected = []; // per job: { jobId, status, perFilter: {id: bool} }
      const nJobs = 3 + rnd(6);
      for (let k = 0; k < nJobs; k++) {
        const jobId = `indeed:j${i}x${k}`;
        const status = rnd(5) === 0 ? 'skipped' : 'new';
        jobs.push({ jobId, board: 'indeed', title: 'Title ' + k, company: 'Co', location: 'Town', status });
      }
      // Give about two thirds of the jobs posting text.
      const hasText = new Set();
      for (const j of jobs) {
        if (rnd(3) > 0) { PT.save(paths, jobs, j.jobId, randText(), 'manual'); hasText.add(j.jobId); }
      }
      // The first job always has text and the old bucket format on every filter, so that case is always covered.
      if (!hasText.has(jobs[0].jobId)) { PT.save(paths, jobs, jobs[0].jobId, randText(), 'manual'); hasText.add(jobs[0].jobId); }
      // Establish stored entries.
      for (let k = 0; k < jobs.length; k++) {
        const j = jobs[k];
        const screen = {};
        for (const f of filters) {
          const kind = k === 0 ? 'old' : pick(['none', 'old', 'screened', 'stale-hash', 'cardonly-null']);
          if (kind === 'old') screen[f.id] = { bucket: pick(['active', 'none', 'unknown']), signals: ['x'] };
          else if (kind === 'stale-hash') screen[f.id] = { verdict: 'clear', evidence: [], hash: 'deadbeef' + rnd(1e6) };
          else if (kind === 'cardonly-null') screen[f.id] = { verdict: 'unverified', evidence: [], hash: null };
          else if (kind === 'screened') {
            const only = jobs.filter(x => x.jobId === j.jobId);
            screenJob(paths, only, j, [f], () => ({}));
            screen[f.id] = j.screen[f.id];
          }
        }
        j.screen = screen;
      }
      // Optionally move text on for some jobs: new text, or text appears, or file removed.
      for (const j of jobs) {
        const r = rnd(5);
        if (r === 0) PT.save(paths, jobs, j.jobId, randText(), 'manual');
        else if (r === 1 && hasText.has(j.jobId)) { fs.unlinkSync(PT.textPath(paths, j.jobId)); }
        else if (r === 2) PT.save(paths, jobs, j.jobId, randText(), 'manual');
      }
      // Independent model of the expectation.
      const current = j => { const t = PT.get(paths, jobs, j.jobId); return t ? PT.hashOf(t.text) : null; };
      for (const j of jobs) {
        const cur = current(j);
        const perFilter = {};
        for (const f of filters) {
          const e = j.screen[f.id];
          const verdictFormat = !!e && typeof e.verdict === 'string';
          perFilter[f.id] = !verdictFormat || e.hash !== cur;
          assert.strictEqual(needsRescreen(paths, jobs, j, f.id), perFilter[f.id], `needsRescreen mismatch for ${j.jobId}/${f.id}`);
        }
        expected.push({ jobId: j.jobId, status: j.status, any: Object.values(perFilter).some(Boolean) });
      }
      // selectTargets without --all: new jobs where some filter needs a rescreen.
      const wanted = expected.filter(e => e.status === 'new' && e.any).map(e => e.jobId).sort();
      const got = selectTargets(paths, jobs, filters).map(j => j.jobId).sort();
      assert.deepStrictEqual(got, wanted);
      // --all selects every open job.
      const all = selectTargets(paths, jobs, filters, { all: true }).map(j => j.jobId).sort();
      assert.deepStrictEqual(all, jobs.filter(j => j.status === 'new').map(j => j.jobId).sort());
      // Screening the selected jobs makes them stable: no further rescreen.
      for (const j of selectTargets(paths, jobs, filters)) screenJob(paths, jobs, j, filters, () => ({}));
      assert.deepStrictEqual(selectTargets(paths, jobs, filters), []);
      // Old-format entry became a verdict-format entry.
      if (jobs[0].status === 'new') assert.strictEqual(typeof jobs[0].screen.f1.verdict, 'string');
      // New text on a screened job triggers exactly that job again.
      const target = jobs.find(j => j.status === 'new');
      if (target) {
        PT.save(paths, jobs, target.jobId, randText() + ' changed', 'manual');
        assert.deepStrictEqual(selectTargets(paths, jobs, filters).map(j => j.jobId), [target.jobId]);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
