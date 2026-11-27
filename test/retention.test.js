// lib/retention.js and `applicant.js cleanup`: on a temp applicant folder, the dry run
// lists the right files and deletes nothing; --apply deletes exactly those.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const R = require('../scripts/lib/retention');
const REPO = path.resolve(__dirname, '..');

const JOBS = [
  { jobId: 'indeed:skip123456', board: 'indeed', nativeId: 'skip123456', status: 'skipped' },
  { jobId: 'indeed:exp1234567', board: 'indeed', nativeId: 'exp1234567', status: 'expired' },
  { jobId: 'mwejobs:7654321', board: 'mwejobs', nativeId: '7654321', status: 'failed-abandoned' },
  { jobId: 'indeed:applied999', board: 'indeed', nativeId: 'applied999', status: 'applied' },
  { jobId: 'indeed:short55555', board: 'indeed', nativeId: 'short55555', status: 'shortlisted' },
];

/** Writes an applicant folder under root/applicants/<id>; returns { dir, all(), expected }. */
function makeApplicant(root, id = 'jane-doe') {
  const dir = path.join(root, 'applicants', id);
  const w = (rel, text = 'x') => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return rel; };
  const keep = [
    w('profile.js', 'module.exports = { search: { boards: [] }, commute: { mode: "OFF" } };\n'),
    w('private.js', 'module.exports = {};\n'), w('.env', 'A=1\n'), w('notes.md'), w('resume.md'),
    w('jobs/jobs.json', JSON.stringify(JOBS)), w('jobs/apply_log.json', '[]'),
    w('chrome-profile/Default/Cookies'), w('chrome-profile/indeed%3Askip123456.png'),
    w('jobs/text/indeed%3Aapplied999.txt'), w('jobs/answers/indeed%3Aapplied999.json'),
    w('screenshots/review-indeed%3Aapplied999.png'), w('screenshots/submit-indeed%3Aapplied999.png'),
    w('jobs/text/indeed%3Ashort55555.txt'), w('jobs/plans/short55555-page1.json'),
    w('screenshots/page.png'), w('jobs/shortlist-2026-11-26.md'),
  ];
  const expected = [
    w('jobs/text/indeed%3Askip123456.txt', 'posting text'), w('jobs/answers/indeed%3Askip123456.json'),
    w('jobs/plans/indeed%3Askip123456-page2.json'), w('screenshots/review-indeed%3Askip123456.png', 'png bytes'),
    w('jobs/text/indeed%3Aexp1234567.txt'), w('jobs/plans/exp1234567.json'),
    w('jobs/answers/mwejobs%3A7654321.json'), w('screenshots/mwe-record-mwejobs%3A7654321.png'),
    w('fixtures-staging/indeed-results.html'), w('fixtures-staging/indeed-results.meta.json'),
  ];
  const all = () => {
    const list = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? walk(f) : list.push(path.relative(dir, f)); } };
    walk(dir);
    return list.sort();
  };
  return { dir, keep, expected: expected.sort(), all };
}
const pathsFor = dir => ({ dir, jobsDir: path.join(dir, 'jobs'), jobs: path.join(dir, 'jobs', 'jobs.json'), applyLog: path.join(dir, 'jobs', 'apply_log.json') });

test('plan lists only never-applied jobs\' files and staged fixtures; remove deletes exactly those', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const a = makeApplicant(root);
  const paths = pathsFor(a.dir);
  const before = a.all();
  const p = R.plan(paths, JOBS);
  assert.deepEqual(p.files.map(f => path.relative(a.dir, f.file)).sort(), a.expected);
  assert.deepEqual(Object.fromEntries(Object.entries(p.groups).map(([k, g]) => [k, g.files])),
    { 'posting text': 2, 'answers log': 2, 'fill plan': 2, 'screenshot': 2, 'staged fixture': 2 });
  assert.equal(p.groups['posting text'].bytes, 'posting text'.length + 1);
  assert.deepEqual(a.all(), before, 'plan deletes nothing');
  const r = R.remove(paths, p.files);
  assert.equal(r.deleted, a.expected.length);
  assert.deepEqual(a.all(), before.filter(f => !a.expected.includes(f)));
  for (const f of a.keep) assert.ok(fs.existsSync(path.join(a.dir, f)), f);
});

test('protected files and the Chrome profile are never deletable', () => {
  const paths = pathsFor('/tmp/x/applicants/a');
  for (const rel of ['jobs/jobs.json', 'jobs/apply_log.json', 'profile.js', '.env', 'private.js', 'chrome-profile/Default/Cookies', '../b/notes.md']) {
    assert.equal(R.deletable(paths, path.join(paths.dir, rel)), false, rel);
  }
  assert.equal(R.deletable(paths, path.join(paths.dir, 'jobs/text/a.txt')), true);
});

test('applicant.js cleanup is a dry run by default; --apply deletes the listed files', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const a = makeApplicant(root);
  const env = { ...process.env, AUTOJOB_NO_NOTIFY: '1' };
  delete env.AUTOJOB_APPLICANT;
  delete env.CDP_URL;
  const run = (...args) => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'applicant.js'), ...args], { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const before = a.all();
  const dry = run('cleanup', 'jane-doe');
  assert.equal(dry.dryRun, true);
  assert.equal(dry.files, a.expected.length);
  assert.equal(dry.list.length, a.expected.length);
  assert.match(dry.next, /--apply/);
  assert.deepEqual(a.all(), before);
  const done = run('cleanup', 'jane-doe', '--apply');
  assert.equal(done.deleted, a.expected.length);
  assert.deepEqual(a.all(), before.filter(f => !a.expected.includes(f)));
});
