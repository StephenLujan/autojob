// setup_profile.js in a throwaway repo copy: a fresh applicant from the template,
// then next / set / skip / add-job / skill-years / add-other-skill / set-private.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const W = require('../scripts/lib/profilewriter');
const REPO = path.resolve(__dirname, '..');

function makeRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.cpSync(path.join(REPO, 'applicants', '_template'), path.join(root, 'applicants', '_template'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  return root;
}
function runner(root) {
  const env = { ...process.env, AUTOJOB_NO_NOTIFY: '1' };
  for (const k of ['AUTOJOB_APPLICANT', 'CDP_URL', 'GOOGLE_MAPS_API_KEY', 'ATS_USERNAME', 'ATS_PASSWORD']) delete env[k];
  return (script, ...args) => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root, env, encoding: 'utf8' });
    assert.ok(r.stdout, `no output from ${script} ${args.join(' ')} (status ${r.status}): ${r.stderr}`);
    return { ...JSON.parse(r.stdout), status: r.status, raw: r.stdout };
  };
}

test('setup_profile.js fills a fresh profile one answer at a time, keeping comments', t => {
  const root = makeRepo(t);
  const run = runner(root);
  assert.equal(run('applicant.js', 'new', 'jane-doe').ok, true);
  const dir = path.join(root, 'applicants', 'jane-doe');
  const file = path.join(dir, 'profile.js');
  const comments = fs.readFileSync(file, 'utf8').match(/\/\/[^\n]*/g);
  const load = () => W.evaluate(fs.readFileSync(file, 'utf8'));

  let r = run('setup_profile.js', 'next');
  assert.equal(r.next.path, 'firstName');
  assert.equal(r.next.current, 'TODO');

  r = run('setup_profile.js', 'set', 'firstName', 'Jane');
  assert.equal(r.ok, true);
  assert.equal(r.next.path, 'lastName');
  run('setup_profile.js', 'set', 'address.zip', '21202');
  assert.equal(load().address.zip, '21202', 'a ZIP stays text');
  run('setup_profile.js', 'set', 'commute.hasCar', 'no');
  assert.equal(load().commute.hasCar, false);
  run('setup_profile.js', 'set', 'commute.maxMinutes', '{"onsite": 40, "hybrid": 60}');
  assert.deepEqual(load().commute.maxMinutes, { onsite: 40, hybrid: 60 });
  run('setup_profile.js', 'set', 'answers.workAuthStatus', 'Authorized');
  assert.equal(load().answers.workAuthStatus, 'authorized');
  run('setup_profile.js', 'set', 'answers.other.Have you worked for this company before?', 'No');
  assert.deepEqual(load().answers.other, { 'Have you worked for this company before?': 'No' });

  // Refusals write nothing.
  const before = fs.readFileSync(file, 'utf8');
  r = run('setup_profile.js', 'set', 'answers.workAuthStatus', 'maybe');
  assert.equal(r.ok, false);
  assert.match(r.error, /must be one of/);
  r = run('setup_profile.js', 'set', 'languages', '[{"language":"Spanish","type":"self-assessed","level":"great"}]');
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /languages\[0\]\.level/);
  r = run('setup_profile.js', 'set', 'search.boards', '["nope"]');
  assert.equal(r.ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), before);

  // Skip and answered paths are not asked again.
  run('setup_profile.js', 'skip', 'lastName');
  r = run('setup_profile.js', 'next');
  assert.equal(r.next.path, 'email');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'setup-state.json'), 'utf8')).skipped, ['lastName']);

  // Jobs, most recent first, then skill years from them.
  run('setup_profile.js', 'add-job', '{"title":"Cashier","employer":"Example Co","start":"2019-03","end":"2021-06"}');
  r = run('setup_profile.js', 'add-job', '{"title":"Shift Leader","employer":"Diner","location":"Towson, MD","start":"2021-09","end":"2024-07"}');
  assert.deepEqual(r.workHistory, ['0: Shift Leader @ Diner (2021-09 to 2024-07)', '1: Cashier @ Example Co (2019-03 to 2021-06)']);
  r = run('setup_profile.js', 'add-job', '{"title":"x","employer":"y","start":"2020-01"}');
  assert.equal(r.ok, false);
  r = run('setup_profile.js', 'skill-years', 'Customer service', '0,1');
  assert.equal(r.text, 'Customer service: 2019-03 to 2021-06 plus 2021-09 to 2024-07 = 5 years 1 month, so 5');
  assert.equal(r.written, false);
  assert.deepEqual(load().skills.paid, []);
  run('setup_profile.js', 'skill-years', 'Customer service', '0,1', '--write');
  run('setup_profile.js', 'add-other-skill', 'Spreadsheets', 'Personal budgeting');
  const p = load();
  assert.deepEqual(p.skills.paid, [{ name: 'Customer service', years: 5, lastUsed: '2024-07' }]);
  assert.deepEqual(p.skills.other, [{ name: 'Spreadsheets', note: 'Personal budgeting' }]);
  assert.equal(p.workHistory[0].location, 'Towson, MD');

  // The file still require()s and kept every comment.
  const text = fs.readFileSync(file, 'utf8');
  for (const c of comments) assert.ok(text.includes(c), `lost ${c}`);
  delete require.cache[require.resolve(file)];
  assert.deepEqual(require(file), p);

  // set-private prints only the key.
  r = run('setup_profile.js', 'set-private', 'eeoAnswers.gender', 'Prefer-Not-Example');
  assert.deepEqual({ ok: r.ok, set: r.set }, { ok: true, set: 'eeoAnswers.gender' });
  assert.ok(!r.raw.includes('Prefer-Not-Example'));
  const priv = path.join(dir, 'private.js');
  assert.equal(W.evaluate(fs.readFileSync(priv, 'utf8')).eeoAnswers.gender, 'Prefer-Not-Example');
  if (process.platform !== 'win32') assert.equal(fs.statSync(priv).mode & 0o777, 0o600);
  r = run('setup_profile.js', 'set-private', 'ssnLast4', '0123');
  assert.equal(W.evaluate(fs.readFileSync(priv, 'utf8')).ssnLast4, '0123');
  assert.ok(!r.raw.includes('0123'));
});
