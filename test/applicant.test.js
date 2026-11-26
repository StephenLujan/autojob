const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../scripts/lib/applicant');

test('takeApplicantFlag reads both flag forms and returns the other args', () => {
  assert.deepEqual(A.takeApplicantFlag(['next', '--applicant', 'jane-doe', '--limit', '5']),
    { id: 'jane-doe', rest: ['next', '--limit', '5'] });
  assert.deepEqual(A.takeApplicantFlag(['--applicant=jane-doe', 'list']), { id: 'jane-doe', rest: ['list'] });
  assert.deepEqual(A.takeApplicantFlag(['list']), { id: null, rest: ['list'] });
});

test('applicant ids are lowercase letters, digits and hyphens', () => {
  assert.ok(A.ID_RE.test('jane-doe2'));
  assert.ok(!A.ID_RE.test('Jane'));
  assert.ok(!A.ID_RE.test('-jane'));
  assert.ok(!A.ID_RE.test('../jane'));
});

test('localDate is the local calendar date as YYYY-MM-DD', () => {
  assert.equal(A.localDate(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

test('applicantPaths puts every file inside the applicant folder', () => {
  const p = A.applicantPaths('jane-doe');
  for (const [k, v] of Object.entries(p)) assert.ok(v.startsWith(p.dir), k);
  assert.ok(p.resumeMd.endsWith('resume.md'));
  assert.ok(p.resumeRaw.endsWith('resume_raw.txt'));
});
