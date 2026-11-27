'use strict';
// Answers-log tests: append/load, currentJob, answersHash stability,
// needsApplicant, and reviewText never printing a secret or private value.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AL = require('../scripts/lib/answerlog');

function tmpPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'answerlog-'));
  const jobsDir = path.join(dir, 'jobs');
  return { dir, jobsDir, answersDir: path.join(jobsDir, 'answers') };
}

test('append and load round-trip, with a file name free of ":"', () => {
  const paths = tmpPaths();
  const jobId = 'indeed:abc123';
  AL.append(paths, jobId, { kind: 'answer', field: 'First name', value: 'Jane', source: 'profile.firstName' });
  AL.append(paths, jobId, { kind: 'action', action: 'click', field: 'Continue' });
  const entries = AL.load(paths, jobId);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].field, 'First name');
  assert.ok(entries[0].ts, 'append adds a timestamp');
  const file = AL.fileFor(paths, jobId);
  assert.ok(!path.basename(file).includes(':'), 'file name has no colon');
  assert.ok(fs.existsSync(file));
});

test('currentJob: explicit id, host match, single applying, else null', () => {
  const jobs = [
    { jobId: 'indeed:1', status: 'applying:reached-ats', url: 'https://www.indeed.com/viewjob?jk=1' },
    { jobId: 'mwejobs:2', status: 'applied', url: 'https://mwejobs.maryland.gov/x' },
    { jobId: 'indeed:3', status: 'applying:form-filled', ats: { url: 'https://boards.greenhouse.io/acme/jobs/9' } },
  ];
  assert.equal(AL.currentJob(jobs, 'https://anything/', 'indeed:3').jobId, 'indeed:3');
  assert.equal(AL.currentJob(jobs, 'https://boards.greenhouse.io/acme/jobs/9').jobId, 'indeed:3');
  assert.equal(AL.currentJob(jobs, 'https://www.indeed.com/viewjob?jk=1').jobId, 'indeed:1');
  // Two applying jobs, no host match -> null.
  assert.equal(AL.currentJob(jobs, 'https://unknown.example/'), null);
  // One applying job -> that one.
  assert.equal(AL.currentJob([jobs[0], jobs[1]], 'https://unknown.example/').jobId, 'indeed:1');
  assert.equal(AL.currentJob([], 'https://x/'), null);
});

test('answersHash is stable for the same content and changes when an answer is added', () => {
  const base = [
    { kind: 'answer', field: 'First name', value: 'Jane', source: 'profile.firstName' },
    { kind: 'action', action: 'click', field: 'Continue' },
  ];
  // Timestamps differ but content is identical -> same hash.
  const a = base.map(e => ({ ...e, ts: '2026-01-01T00:00:00Z' }));
  const b = base.map(e => ({ ...e, ts: '2026-02-02T12:00:00Z' }));
  assert.equal(AL.answersHash(a), AL.answersHash(b));
  const more = [...a, { kind: 'answer', field: 'Email', value: 'j@x.com', source: 'profile.email', ts: 'z' }];
  assert.notEqual(AL.answersHash(a), AL.answersHash(more));
  // Follow-up entries are scoped separately.
  const withFollow = [...a, { kind: 'answer', field: 'Date', value: '2026-01-01', source: 'x', followUp: 'mwe-record', ts: 'z' }];
  assert.equal(AL.answersHash(withFollow), AL.answersHash(a), 'main hash ignores follow-up entries');
  assert.notEqual(AL.answersHash(withFollow, 'mwe-record'), AL.answersHash(a, 'mwe-record'));
});

test('needsApplicant returns legal-consent, identity, reference and essay answer entries', () => {
  const entries = [
    { kind: 'answer', field: 'First name', fieldKind: null },
    { kind: 'answer', field: 'Background check', fieldKind: 'legal-consent' },
    { kind: 'answer', field: 'DOB', fieldKind: 'identity' },
    { kind: 'answer', field: 'Reference', fieldKind: 'reference' },
    { kind: 'answer', field: 'Cover letter', fieldKind: 'essay' },
    { kind: 'action', field: 'Continue', fieldKind: 'legal-consent' }, // not an answer entry
  ];
  const got = AL.needsApplicant(entries).map(e => e.field);
  assert.deepEqual(got, ['Background check', 'DOB', 'Reference', 'Cover letter']);
});

test('reviewText never prints a secret, private or (under answer policy) EEO value', () => {
  const job = { title: 'Barista', company: 'Cafe' };
  const entries = [
    { kind: 'answer', field: 'Email', value: 'jane@example.com', source: 'profile.email' },
    { kind: 'answer', field: 'Password', value: '(secret ATS_PASSWORD)', source: '.env' },
    { kind: 'answer', field: 'Date of birth', value: '(private.js dateOfBirth)', source: 'private.js dateOfBirth', fieldKind: 'identity' },
    { kind: 'answer', field: 'Gender', value: '(eeoAnswers.gender)', source: 'eeoAnswers', fieldKind: 'eeo:gender' },
    { kind: 'answer', field: 'Background check', value: 'Agreed', source: 'applicant', fieldKind: 'legal-consent' },
  ];
  const text = AL.reviewText(job, entries, { eeoPolicy: 'answer', screenshot: '/x/review.png' });
  assert.ok(text.includes('jane@example.com'));
  assert.ok(text.includes('(saved password)'));
  assert.ok(!text.includes('ATS_PASSWORD'));
  assert.ok(text.includes('(from your private file)'));
  assert.ok(text.includes('(your saved EEO answer)'));
  assert.ok(text.includes('Needs your OK:'));
  assert.ok(text.includes('Background check'));
  assert.ok(text.includes('Date of birth'));
  assert.ok(text.includes('/x/review.png'));
});
