// scripts/lib/health.js (profileHealth, identityIn, signInSecrets, envProblems), the
// window check in scripts/lib/cdp.js, Guards.summarySentences and start.js setupCheck.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../scripts/lib/applicant');
const Health = require('../scripts/lib/health');
const Cdp = require('../scripts/lib/cdp');
const Guards = require('../scripts/lib/guards');
const { setupCheck } = require('../scripts/start');

test('identityIn: first and last name as words in any order and case, or the email', () => {
  const p = { firstName: 'Jane', lastName: 'Doe', email: 'jd1987@example.com' };
  assert.deepEqual(Health.identityIn('Welcome back, JANE DOE | Sign Out', p), { nameFound: true, emailFound: false });
  assert.deepEqual(Health.identityIn('Doe, Jane', p), { nameFound: true, emailFound: false });
  assert.deepEqual(Health.identityIn('Signed in as JD1987@Example.com', p), { nameFound: false, emailFound: true });
  assert.deepEqual(Health.identityIn('Welcome, Janet Doerr', p), { nameFound: false, emailFound: false });
  assert.deepEqual(Health.identityIn('Welcome, Jane', p), { nameFound: false, emailFound: false });
  assert.deepEqual(Health.identityIn('TODO TODO', { firstName: 'TODO', lastName: 'TODO', email: null }), { nameFound: false, emailFound: false });
});

test('signInSecrets lists the fillSecret env names of a scripted signIn action', () => {
  assert.deepEqual(Health.signInSecrets({ actions: { signIn: { steps: [{ type: 'goto', to: 'loginUrl' }, { type: 'fillSecret', label: 'User', env: 'X_USERNAME' }, { type: 'fillSecret', label: 'Pass', env: 'X_PASSWORD' }] } } }), ['X_USERNAME', 'X_PASSWORD']);
  assert.deepEqual(Health.signInSecrets(require('../scripts/boards/indeed')), []);
  assert.deepEqual(Health.signInSecrets({ actions: { signIn: { run: () => 1 } } }), []);
});

test('envProblems names an unquoted # value by key only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-env-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, "GOOD='a#b'\nBAD=secret#tail\nPLAIN=value\n");
  const p = Health.envProblems(file);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(p.length, 1);
  assert.match(p[0], /BAD contains "#"/);
  assert.ok(!p[0].includes('secret'), 'the value is never printed');
});

test('profileHealth returns health only: no policies, commute or search', () => {
  const id = `zz-health-${process.pid}-${Date.now()}`;
  const dir = path.join(A.APPLICANTS_DIR, id);
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile.js'), `module.exports = ${JSON.stringify({
    firstName: 'Health', lastName: 'Check', resumeFile: 'none.pdf', commute: { mode: 'OFF' },
    search: { boards: ['mwejobs'] }, policies: { submit: 'approve-each', eeo: 'decline' }, browser: { cdpPort: 19777 },
  })};\n`);
  fs.writeFileSync(path.join(dir, 'jobs', 'jobs.json'), '[{"jobId":"mwejobs:1"},{"jobId":"mwejobs:2"}]');
  try {
    const h = Health.profileHealth(id);
    assert.deepEqual(Object.keys(h).sort(), ['boards', 'cdpPort', 'jobsTracked', 'notes', 'problems', 'secrets', 'unknown']);
    assert.ok(h.notes.some(n => /Terms of use not reviewed for: mwejobs\./.test(n)), JSON.stringify(h.notes));
    assert.equal(h.cdpPort, 19777);
    assert.equal(h.jobsTracked, 2);
    assert.deepEqual(h.boards.enabled, ['mwejobs']);
    assert.ok(h.problems.some(p => /Resume file missing/.test(p)), JSON.stringify(h.problems));
    assert.ok(h.problems.some(p => /No Chrome profile yet/.test(p)));
    // Secrets are reported set/missing, never with values.
    assert.ok(Object.values(h.secrets).every(v => v === 'set' || v === 'missing'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('profileMatch: the profile path must be inside the applicant\'s chrome-profile folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-win-'));
  const own = path.join(dir, 'chrome-profile');
  fs.mkdirSync(path.join(own, 'Default'), { recursive: true });
  try {
    assert.equal(Cdp.profileMatch(path.join(own, 'Default'), own).ok, true);
    assert.equal(Cdp.profileMatch(path.join(own, 'Profile 1') + '\n', own).ok, true);
    assert.equal(Cdp.profileMatch(path.join(dir, 'other', 'Default'), own).ok, false);
    assert.equal(Cdp.profileMatch(path.join(own, 'Default'), path.join(dir, 'Chrome-Profile'), 'linux').ok, false);
    assert.equal(Cdp.profileMatch(path.join(own, 'Default').toUpperCase(), own, 'win32').ok, true, 'case-insensitive on Windows');
    const none = Cdp.profileMatch('', own);
    assert.equal(none.ok, false);
    assert.match(none.detail, /chrome:\/\/version/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('windowCheck reports nothing running when the port does not answer', async () => {
  const chromium = { connectOverCDP: async () => { throw new Error('ECONNREFUSED'); } };
  const r = await Cdp.windowCheck({ cdpUrl: 'http://127.0.0.1:9', paths: { chromeProfile: '/nowhere' } }, { chromium });
  assert.deepEqual([r.ok, r.running], [false, false]);
});

test('Guards.summarySentences: paused boards, blocked sign-ins and low budgets', () => {
  const now = new Date(2026, 10, 26, 14, 0).getTime();
  const until = new Date(2026, 10, 26, 14, 35).toISOString();
  const tomorrow = new Date(2026, 10, 27, 9, 5).toISOString();
  const lines = Guards.summarySentences({
    blocks: [{ board: 'indeed', until, reason: 'wall' }, { board: 'lever', until, reason: 'rate-limited' }],
    loginBlocks: [{ board: 'mwejobs', until: tomorrow }],
    lowBudgets: [{ board: 'indeed', pagesLeftToday: 1, budget: 150 }],
  }, { now, nameOf: id => ({ indeed: 'Indeed', mwejobs: 'MWEJobs', lever: 'Lever' }[id]) });
  assert.deepEqual(lines, [
    'Indeed is paused until 14:35 (anti-bot check).',
    'Lever is paused until 14:35 (too many requests).',
    'Automatic sign-in to MWEJobs is blocked until Fri 09:05 (a sign-in failed).',
    'Indeed has 1 page load left today (of 150).',
  ]);
  assert.deepEqual(Guards.summarySentences({ blocks: [], loginBlocks: [], lowBudgets: [] }), []);
});

test('start.js setupCheck: Node version and node_modules/playwright', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'start-setup-'));
  try {
    assert.match(setupCheck('22.2.0', root), /too old/);
    assert.match(setupCheck('20.11.1', root), /too old/);
    assert.match(setupCheck('22.3.0', root), /npm packages are not installed/);
    fs.mkdirSync(path.join(root, 'node_modules', 'playwright'), { recursive: true });
    assert.equal(setupCheck('22.3.0', root), null);
    assert.equal(setupCheck('24.1.0', root), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
