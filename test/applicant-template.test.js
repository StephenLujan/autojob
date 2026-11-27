'use strict';
// Property 8: the template profile validates clean.
// Validates: Requirements 8.1, 8.2, 8.3, 9.10
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSkills, validateWorkAuth, validateLanguages } = require('../scripts/lib/applicant.js');

const profile = require('../applicants/_template/profile.js');

test('template profile: validateSkills returns []', () => {
  assert.deepEqual(validateSkills(profile), []);
});

test('template profile: validateWorkAuth returns []', () => {
  assert.deepEqual(validateWorkAuth(profile), []);
});

test('template profile: validateLanguages returns []', () => {
  assert.deepEqual(validateLanguages(profile), []);
});
test('template defaults: commute filter OFF until a Maps key exists, one application per chat', () => {
  assert.equal(profile.commute.mode, 'OFF');
  assert.equal(profile.policies.jobsPerSession, 1);
  assert.equal(profile.policies.confirmBeforeNextJob, true);
});
