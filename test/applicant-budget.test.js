// policies.dailyPageBudget: validateDailyPageBudget, the template default, and `applicant.js show`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const A = require('../scripts/lib/applicant');

const REPO = path.resolve(__dirname, '..');
const budget = v => ({ policies: { dailyPageBudget: v } });

test('absent or null is fine; valid board ids with positive integers are fine', () => {
  assert.deepEqual(A.validateDailyPageBudget({}), []);
  assert.deepEqual(A.validateDailyPageBudget({ policies: {} }), []);
  assert.deepEqual(A.validateDailyPageBudget(budget(null)), []);
  assert.deepEqual(A.validateDailyPageBudget(budget({ indeed: 150, mwejobs: 300 })), []);
  assert.deepEqual(A.validateDailyPageBudget(budget({})), []);
  assert.deepEqual(A.validateDailyPageBudget(undefined), []);
});

test('a non-object, an unknown or feed board id, and non-positive or non-integer values are problems', () => {
  for (const bad of [150, 'lots', [150]]) {
    const p = A.validateDailyPageBudget(budget(bad));
    assert.equal(p.length, 1, JSON.stringify(bad));
    assert.match(p[0], /policies\.dailyPageBudget must be an object/);
  }
  assert.match(A.validateDailyPageBudget(budget({ linkedin: 100 }))[0], /unknown board "linkedin"/);
  assert.match(A.validateDailyPageBudget(budget({ greenhouse: 100 }))[0], /unknown board "greenhouse"/);
  for (const n of [0, -5, 1.5, '150', null]) {
    const p = A.validateDailyPageBudget(budget({ indeed: n }));
    assert.equal(p.length, 1, JSON.stringify(n));
    assert.match(p[0], /policies\.dailyPageBudget\.indeed must be a positive whole number/);
  }
});

test('the template profile sets Indeed 150 and MWEJobs 300 and validates clean', () => {
  const profile = require('../applicants/_template/profile.js');
  assert.deepEqual(profile.policies.dailyPageBudget, { indeed: 150, mwejobs: 300 });
  assert.deepEqual(A.validateDailyPageBudget(profile), []);
});

test('applicant.js show reports a bad budget', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'applicant-budget-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const dir = path.join(root, 'applicants', 'fixture');
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile.js'), `module.exports = ${JSON.stringify({
    firstName: 'T', lastName: 'U', resumeFile: 'r.pdf', commute: { mode: 'OFF' }, search: {},
    policies: { dailyPageBudget: { indeed: 0 } },
  })};\n`);
  const env = { ...process.env };
  delete env.AUTOJOB_APPLICANT;
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'applicant.js'), 'show', 'fixture'], { cwd: root, env, encoding: 'utf8' });
  const out = JSON.parse(r.stdout);
  assert.ok(out.problems.some(p => /policies\.dailyPageBudget\.indeed must be a positive whole number/.test(p)), JSON.stringify(out.problems));
});
