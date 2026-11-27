'use strict';
// Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 7.11, 9.8
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateWorkAuth, WORK_AUTH_STATUSES, WORK_AUTH_EXPECTED } = require('../scripts/lib/applicant');

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const prof = (answers) => ({ answers });

// Feature: skills-split-setup, Property 6
test('Property 6: disagreement reported exactly when a non-null boolean mismatches the status', () => {
  for (let i = 0; i < 300; i++) {
    const status = pick(WORK_AUTH_STATUSES);
    const answers = {
      workAuthStatus: status,
      workAuthorized: pick([true, false, null]),
      requiresSponsorship: pick([true, false, null]),
    };
    const exp = WORK_AUTH_EXPECTED[status];
    const mismatched = ['workAuthorized', 'requiresSponsorship'].filter(
      (k) => answers[k] !== null && answers[k] !== exp[k]
    );
    const problems = validateWorkAuth(prof(answers));
    assert.equal(problems.length, mismatched.length, JSON.stringify(answers));
    for (const k of mismatched) {
      assert.ok(problems.some((p) => p.includes(`answers.${k}`) && p.includes(status)), JSON.stringify(answers));
    }
  }
});

test('each status with matching booleans yields no problems', () => {
  for (const s of WORK_AUTH_STATUSES) {
    assert.deepEqual(validateWorkAuth(prof({ workAuthStatus: s, ...WORK_AUTH_EXPECTED[s] })), []);
  }
});

test('each status with one disagreeing boolean yields one problem', () => {
  for (const s of WORK_AUTH_STATUSES) {
    for (const k of ['workAuthorized', 'requiresSponsorship']) {
      const answers = { workAuthStatus: s, ...WORK_AUTH_EXPECTED[s] };
      answers[k] = !answers[k];
      const problems = validateWorkAuth(prof(answers));
      assert.equal(problems.length, 1);
      assert.match(problems[0], new RegExp(`answers\\.${k}`));
    }
  }
});

test('null or missing status yields no problems', () => {
  assert.deepEqual(validateWorkAuth(prof({ workAuthStatus: null, workAuthorized: true, requiresSponsorship: true })), []);
  assert.deepEqual(validateWorkAuth(prof({ workAuthorized: false })), []);
  assert.deepEqual(validateWorkAuth({}), []);
  assert.deepEqual(validateWorkAuth(null), []);
});

test('null booleans are never reported', () => {
  for (const s of WORK_AUTH_STATUSES) {
    assert.deepEqual(validateWorkAuth(prof({ workAuthStatus: s, workAuthorized: null, requiresSponsorship: null })), []);
  }
});

test('invalid status string yields a single problem naming the allowed values', () => {
  for (const bad of ['citizen', '', 'Authorized', 42, true]) {
    const problems = validateWorkAuth(prof({ workAuthStatus: bad, workAuthorized: true, requiresSponsorship: false }));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /workAuthStatus must be one of/);
  }
});
