'use strict';
// jobs.js review / approve and jobstore recordApproval / clearApproval.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../scripts/lib/jobstore');
const AL = require('../scripts/lib/answerlog');

function mkPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-review-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  return {
    dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json'),
    answersDir: path.join(jobsDir, 'answers'), screenshots: path.join(dir, 'screenshots'),
  };
}

test('recordApproval stores { at, logHash, entries, note } and clearApproval removes it', () => {
  const paths = mkPaths();
  const jobs = [{ jobId: 'indeed:1', board: 'indeed', title: 'T', company: 'C', status: 'applying:form-filled' }];
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
  const loaded = S.loadJobs(paths);
  S.recordApproval(paths, loaded, 'indeed:1', 'submit', { logHash: 'abc', entries: 3, note: 'go ahead' });
  let saved = S.loadJobs(paths);
  assert.equal(saved[0].approvals.submit.logHash, 'abc');
  assert.equal(saved[0].approvals.submit.entries, 3);
  assert.equal(saved[0].approvals.submit.note, 'go ahead');
  assert.ok(saved[0].approvals.submit.at);
  S.clearApproval(paths, saved, 'indeed:1', 'submit');
  saved = S.loadJobs(paths);
  assert.equal(saved[0].approvals.submit, undefined);
  // approvals is reserved: a board card may not overwrite it.
  assert.ok(S.RESERVED.has('approvals'));
});

test('answersHash changes when an answer entry is added (approval invalidation)', () => {
  const paths = mkPaths();
  const jobId = 'indeed:2';
  AL.append(paths, jobId, { kind: 'answer', field: 'First name', value: 'Jane', source: 'profile' });
  const h1 = AL.answersHash(AL.load(paths, jobId));
  AL.append(paths, jobId, { kind: 'answer', field: 'Email', value: 'j@x.com', source: 'profile' });
  const h2 = AL.answersHash(AL.load(paths, jobId));
  assert.notEqual(h1, h2);
});

test('lastTimestamp returns the newest entry time', () => {
  assert.equal(AL.lastTimestamp([{ ts: '2026-01-01T00:00:00Z' }, { ts: '2026-03-01T00:00:00Z' }, { ts: '2026-02-01T00:00:00Z' }]), '2026-03-01T00:00:00Z');
  assert.equal(AL.lastTimestamp([]), null);
});
