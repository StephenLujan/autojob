// Feature: posting-text-screening, Property 21: Screening and saving posting text never change commute data
// **Validates: Requirements 9.5**
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PT = require('../scripts/lib/postingtext');
const S = require('../scripts/lib/jobstore');
const { screenJob, selectTargets, applySkips } = require('../scripts/lib/screening');
const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const WORDS = ['software', 'engineer', 'remote', 'Acme', 'cloud', 'python', 'Main', 'St'];
const text = () => Array.from({ length: 3 + rnd(15) }, () => pick(WORDS)).join(' ') + ' #' + rnd(1e9);
function randCommute() {
  return {
    mode: pick(['transit', 'driving']), minutes: rnd(200), ok: rnd(2) === 0,
    legs: Array.from({ length: rnd(3) }, () => ({ from: text(), to: text(), mins: rnd(90) })),
    checkedAt: new Date(rnd(1e12)).toISOString(), note: rnd(2) ? null : text(),
  };
}
test('Property 21: saving posting text and screening leave commute and address fields unchanged', () => {
  for (let i = 0; i < ITER; i++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop21-'));
    try {
      const jobsDir = path.join(dir, 'jobs');
      fs.mkdirSync(jobsDir, { recursive: true });
      const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
      const jobs = [];
      for (let k = 0; k < 1 + rnd(5); k++) {
        const j = { jobId: `indeed:j${i}x${k}`, board: 'indeed', title: 'T ' + text(), company: 'Co', location: text(), status: pick(['new', 'new', 'shortlisted']) };
        if (rnd(4)) j.commute = randCommute();
        if (rnd(2)) j.address = text();
        if (rnd(2)) j.street = text();
        if (rnd(2)) j.addressSource = pick(['page', 'card', 'maps']);
        if (rnd(2)) j.addressResolved = { line: text(), lat: Math.random(), lng: Math.random() };
        jobs.push(j);
      }
      const before = JSON.parse(JSON.stringify(jobs));
      const keys = ['commute', 'address', 'street', 'addressSource', 'addressResolved', 'location'];
      const check = () => jobs.forEach((j, n) => keys.forEach(k => assert.deepStrictEqual(j[k], before[n][k], `${j.jobId}.${k}`)));
      const flagIds = new Set(jobs.filter(() => rnd(2)).map(j => j.jobId));
      const filters = [{ id: 'f1', classify: ({ job }) => flagIds.has(job.jobId) ? { verdict: 'flagged', evidence: [{ quote: job.title, reason: 'r' }] } : { verdict: 'clear', evidence: [] } }];
      for (const j of jobs) if (rnd(3)) PT.save(paths, jobs, j.jobId, text(), 'manual');
      check();
      const opts = { all: !!rnd(2) };
      for (const t of selectTargets(paths, jobs, filters, opts)) screenJob(paths, jobs, t, filters, () => ({}));
      check();
      applySkips(paths, jobs, selectTargets(paths, jobs, filters, { all: true }), filters, { skip: !!rnd(2) });
      check();
      applySkips(paths, jobs, selectTargets(paths, jobs, filters, { all: true }), filters, { skip: true });
      check();
      S.saveJobs(paths, jobs);
      const disk = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
      disk.forEach((j, n) => keys.forEach(k => assert.deepStrictEqual(j[k], before[n][k], `disk ${j.jobId}.${k}`)));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
