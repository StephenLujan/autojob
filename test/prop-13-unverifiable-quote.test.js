'use strict';
// Property 13: Screen_Runner never trusts an unverifiable flagged quote.
// **Validates: Requirements 7.3, 9.3**
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Screening = require('../scripts/lib/screening');
const PostingText = require('../scripts/lib/postingtext');

const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'engineer', 'team', 'cloud', 'data', 'nurse', 'store'];
const phrase = (min, max) => Array.from({ length: min + rnd(max - min + 1) }, () => pick(WORDS)).join(' ');

function setup(withText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop13-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const jobId = 'indeed:' + rnd(1e9);
  const job = { jobId, title: phrase(1, 3), company: 'Co ' + phrase(1, 2), location: 'Loc ' + phrase(1, 2), source: 'indeed', status: 'new' };
  const jobs = [job];
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
  if (withText) PostingText.save(paths, jobs, jobId, phrase(5, 40), 'manual');
  return { paths, jobs, job, dir };
}

const stub = (id, result) => ({ id, name: id, classify: () => result });

test('flagged with no evidence, or only unverifiable quotes, is stored as unverified with a note', () => {
  for (let i = 0; i < ITER; i++) {
    const { paths, jobs, job, dir } = setup(Math.random() < 0.5);
    try {
      const fid = 'f' + rnd(1000);
      const bad = pick([
        [],
        undefined,
        [{ quote: 'NOT-PRESENT-' + rnd(1e9), rule: 'r' }],
        [{ quote: '', rule: 'r' }],
        [{ quote: 'NOPE-' + rnd(1e9), rule: 'r', field: 'company' }],
        [{ quote: 'NOPE-' + rnd(1e9), rule: 'r', field: 'location' }],
        [{ quote: 'a', rule: 'r', field: 'missingfield' }],
        [{ quote: 'x', rule: 'r' }, { quote: 'NOPE2-' + rnd(1e9), rule: 'r' }].slice(1),
      ]);
      const result = bad === undefined ? { verdict: 'flagged' } : { verdict: 'flagged', evidence: bad };
      const stored = Screening.screenJob(paths, jobs, job, [stub(fid, result)], () => ({}));
      assert.strictEqual(stored[fid].verdict, 'unverified');
      assert.ok(stored[fid].note.includes(fid), 'note names the filter');
      assert.strictEqual(job.screen[fid].verdict, 'unverified');
      assert.ok(job.screen[fid].note.includes(fid));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('flagged with a verifiable quote (scanned text or named field) stays flagged', () => {
  for (let i = 0; i < ITER; i++) {
    const { paths, jobs, job, dir } = setup(Math.random() < 0.5);
    try {
      const fid = 'g' + rnd(1000);
      const input = Screening.scannedInputFor(paths, jobs, job);
      const useField = Math.random() < 0.5;
      const src = useField ? job.company : input.scannedText;
      const start = rnd(src.length);
      const quote = src.slice(start, start + 1 + rnd(Math.max(1, src.length - start)));
      const ev = useField ? { quote, rule: 'r', field: 'company' } : { quote, rule: 'r' };
      // an unverifiable item alongside is fine: one verifiable quote suffices
      const evidence = Math.random() < 0.5 ? [{ quote: 'NOPE-' + rnd(1e9), rule: 'r' }, ev] : [ev];
      const stored = Screening.screenJob(paths, jobs, job, [stub(fid, { verdict: 'flagged', evidence })], null);
      assert.strictEqual(stored[fid].verdict, 'flagged');
      assert.strictEqual(stored[fid].note, undefined);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('verifyVerdict never downgrades clear/unverified and returns evidence-free unverified for bad flags', () => {
  for (let i = 0; i < ITER; i++) {
    const v = pick(['clear', 'unverified']);
    const ev = [{ quote: 'whatever-' + rnd(100), rule: 'r' }];
    const out = Screening.verifyVerdict('f', { title: 't' }, 'scanned', { verdict: v, evidence: ev });
    assert.deepStrictEqual(out, { verdict: v, evidence: ev });
    const bad = Screening.verifyVerdict('fx', { title: 't' }, 'scanned', { verdict: 'flagged', evidence: [{ quote: 'zzz' + rnd(100), rule: 'r' }] });
    assert.strictEqual(bad.verdict, 'unverified');
    assert.ok(bad.note.includes('fx'));
  }
});
