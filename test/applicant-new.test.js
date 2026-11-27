// `applicant.js new` in a throwaway repo copy: owner-only permissions and the
// CDP port default (9300, then the next free port).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'applicant-new-'));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.cpSync(path.join(REPO, 'applicants', '_template'), path.join(root, 'applicants', '_template'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir');
  test.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function run(root, ...args) {
  const env = { ...process.env };
  delete env.AUTOJOB_APPLICANT;
  delete env.CDP_URL;
  delete env.GOOGLE_MAPS_API_KEY;
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'applicant.js'), ...args],
    { cwd: root, env, encoding: 'utf8' });
  assert.ok(r.stdout, `no output (status ${r.status}): ${r.stderr}`);
  return JSON.parse(r.stdout);
}

const mode = p => fs.statSync(p).mode & 0o777;

test('new applicant gets port 9300, then 9301 for the next one', () => {
  const root = makeRepo();
  const a = run(root, 'new', 'jane-doe');
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.strictEqual(a.cdpPort, 9300);
  assert.match(fs.readFileSync(path.join(root, 'applicants', 'jane-doe', 'profile.js'), 'utf8'), /cdpPort: 9300\b/);
  const b = run(root, 'new', 'john-doe');
  assert.strictEqual(b.cdpPort, 9301);
  assert.match(fs.readFileSync(path.join(root, 'applicants', 'john-doe', 'profile.js'), 'utf8'), /cdpPort: 9301\b/);
});

test('new applicant folder is 700 and .env / private.js are 600', { skip: process.platform === 'win32' && 'file modes are not used on Windows' }, () => {
  const root = makeRepo();
  const a = run(root, 'new', 'jane-doe');
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.strictEqual(a.permissionsNote, undefined);
  const dir = path.join(root, 'applicants', 'jane-doe');
  assert.strictEqual(mode(dir), 0o700);
  assert.strictEqual(mode(path.join(dir, '.env')), 0o600);
  assert.strictEqual(mode(path.join(dir, 'private.js')), 0o600);
});

test('a fresh applicant has the commute filter off, so show reports no Maps-key problem', () => {
  const root = makeRepo();
  assert.strictEqual(run(root, 'new', 'jane-doe').ok, true);
  const show = run(root, 'show');
  assert.ok(Array.isArray(show.problems), JSON.stringify(show));
  assert.ok(!show.problems.some(p => /GOOGLE_MAPS_API_KEY/.test(p)), JSON.stringify(show.problems));
  assert.strictEqual(show.secrets.GOOGLE_MAPS_API_KEY, 'missing');
  // Unreviewed board terms are a note, not a problem.
  assert.ok(show.notes.some(n => /Terms of use not reviewed for: indeed\b/.test(n)), JSON.stringify(show.notes));
  assert.ok(!show.problems.some(p => /Terms of use/.test(p)));
});
