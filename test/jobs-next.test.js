// `jobs.js next` ordering: submitted-unconfirmed first, then pending follow-ups,
// then applying:*, then shortlisted. Runs jobs.js with a preload that fakes the
// applicant context and jobs.json (same trick as test/jobs-list.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function next(t, jobs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-next-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'jobs.json');
  fs.writeFileSync(file, JSON.stringify(jobs));
  const preload = path.join(dir, 'preload.js');
  fs.writeFileSync(preload, `
    const fs = require('fs');
    require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
      () => ({ id: 't', paths: {}, argv: process.argv.slice(2) });
    require(${JSON.stringify(path.join(ROOT, 'scripts/lib/jobstore.js'))}).loadJobs =
      () => JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
  `);
  const r = spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), 'next'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const job = (id, status, extra = {}) => ({ jobId: `x:${id}`, board: 'x', nativeId: id, title: `T${id}`, company: 'C', location: 'L', status, ...extra });
const unconfirmed = job('u', 'submitted-unconfirmed', { statusDate: '2026-11-26T15:04:00.000Z' });
const followUp = job('f', 'applied', { appliedDate: '2026-11-20', followUps: [{ id: 'mwe-record', label: 'Record it', state: 'pending' }] });
const applying = job('a', 'applying:reached-ats');
const shortlisted = job('s', 'shortlisted', { shortlistRank: 1, shortlistDate: '2026-11-26' });

test('next serves submitted-unconfirmed first, with a do-not-resubmit hint', t => {
  const r = next(t, [shortlisted, applying, followUp, unconfirmed]);
  assert.equal(r.next.jobId, 'x:u');
  assert.equal(r.next.status, 'submitted-unconfirmed');
  assert.match(r.hint, /^Submit was clicked at 2026-11-\d\d \d\d:\d\d but success wasn't confirmed\. Do NOT click Submit again\./);
  assert.match(r.hint, /jobs\.js set x:u applied --method/);
  assert.match(r.hint, /jobs\.js set x:u applying:form-filled --note/);
  assert.deepEqual(r.remaining, { submittedUnconfirmed: 1, followUps: 1 });
});

test('then pending follow-ups, then applying, then shortlisted', t => {
  assert.equal(next(t, [shortlisted, applying, followUp]).next.jobId, 'x:f');
  assert.equal(next(t, [shortlisted, applying]).next.jobId, 'x:a');
  assert.equal(next(t, [shortlisted]).next.jobId, 'x:s');
  assert.equal(next(t, [job('n', 'new')]).next, null);
});

// job-application.md STEP 1 is "run jobs.js next and follow its hint", so every branch it
// used to describe must be in a hint.
test('every next branch carries a hint that says what to do', t => {
  const f = next(t, [followUp]);
  assert.match(f.hint, /Do NOT apply again/);
  assert.match(f.hint, /"After applying" section of \.kiro\/steering\/board-x\.md/);
  assert.match(f.hint, /jobs\.js followup x:f mwe-record done --note .*then node scripts\/jobs\.js next/);
  const a = next(t, [applying]);
  assert.match(a.hint, /Read \.kiro\/steering\/board-x\.md \(only that file\).*STEP 3.*Do not restart from search/);
  const ff = next(t, [job('ff', 'applying:form-filled')]);
  assert.match(ff.hint, /check every page is still filled.*STEP 4.*jobs\.js review x:ff.*pw\.js submit x:ff/);
  const s = next(t, [{ ...shortlisted, url: 'https://x.example/job/s' }]);
  assert.match(s.hint, /STEP 2.*board-x\.md.*pw\.js goto "https:\/\/x\.example\/job\/s"/);
  const empty = next(t, []);
  assert.equal(empty.next, null);
  assert.match(empty.hint, /shortlist is empty.*TASK 1/);
});
