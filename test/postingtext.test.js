// Unit tests for scripts/lib/postingtext.js (requirements 12.1, 12.6-12.8)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PT = require('../scripts/lib/postingtext');
const { localDate } = require('../scripts/lib/applicant');

function setup(jobIds = ['indeed:abc123']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptunit-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  const jobs = jobIds.map(jobId => ({ jobId, title: 'T', status: 'new' }));
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
  return { paths, jobs, dir };
}
const cleanup = dir => fs.rmSync(dir, { recursive: true, force: true });

test('safeJobId escapes ":", "/", "\\" and unicode; keeps safe chars', () => {
  assert.strictEqual(PT.safeJobId('indeed:abc.1_2-3'), 'indeed%3Aabc.1_2-3');
  assert.strictEqual(PT.safeJobId('a/b'), 'a%2Fb');
  assert.strictEqual(PT.safeJobId('a\\b'), 'a%5Cb');
  assert.strictEqual(PT.safeJobId('é'), '%E9');
  assert.strictEqual(PT.safeJobId('漢'), '%u6F22');
  for (const id of ['x:y/z\\w', 'é漢😀', '../..', '%41']) {
    const s = PT.safeJobId(id);
    assert.ok(!/[:/\\]/.test(s), s);
    assert.strictEqual(PT.unsafeJobId(s), id);
  }
  assert.notStrictEqual(PT.safeJobId('%41'), PT.safeJobId('A'));
});

test('one save produces expected path, content and metadata', () => {
  const { paths, jobs, dir } = setup();
  try {
    const text = 'Hello posting\nSecond line';
    const res = PT.save(paths, jobs, 'indeed:abc123', text, 'manual');
    assert.deepStrictEqual(res, { jobId: 'indeed:abc123', length: text.length, truncated: false, changed: true });
    const file = path.join(paths.jobsDir, 'text', 'indeed%3Aabc123.txt');
    assert.strictEqual(PT.textPath(paths, 'indeed:abc123'), file);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
    const stored = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'))[0].postingText;
    const today = localDate();
    assert.deepStrictEqual(stored, {
      hash: PT.hashOf(text), length: text.length, source: 'manual',
      fetchedDate: today, truncated: false, textChangedDate: today,
    });
    assert.deepStrictEqual(PT.get(paths, jobs, 'indeed:abc123'),
      { text, length: text.length, truncated: false, hash: PT.hashOf(text) });
  } finally { cleanup(dir); }
});

test('overwrite happens only when the hash changes; textChangedDate follows', () => {
  const { paths, jobs, dir } = setup();
  try {
    const id = 'indeed:abc123';
    PT.save(paths, jobs, id, 'one', 'manual');
    const file = PT.textPath(paths, id);
    // Age the dates, then resave identical text.
    jobs[0].postingText.textChangedDate = '2020-01-01';
    jobs[0].postingText.fetchedDate = '2020-01-01';
    const mtimeBefore = fs.statSync(file).mtimeMs;
    fs.utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 1));
    const same = PT.save(paths, jobs, id, 'one', 'pw-read');
    assert.strictEqual(same.changed, false);
    assert.strictEqual(fs.statSync(file).mtime.getFullYear(), 2020, 'file not rewritten');
    assert.strictEqual(jobs[0].postingText.textChangedDate, '2020-01-01');
    assert.strictEqual(jobs[0].postingText.fetchedDate, localDate());
    assert.strictEqual(jobs[0].postingText.source, 'pw-read');
    assert.ok(mtimeBefore > 0);
    // Changed text rewrites and advances textChangedDate.
    const diff = PT.save(paths, jobs, id, 'two', 'feed');
    assert.strictEqual(diff.changed, true);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'two');
    assert.strictEqual(jobs[0].postingText.textChangedDate, localDate());
  } finally { cleanup(dir); }
});

test('text over SIZE_CAP is truncated and flagged', () => {
  const { paths, jobs, dir } = setup();
  try {
    const raw = 'a'.repeat(PT.SIZE_CAP + 50);
    const res = PT.save(paths, jobs, 'indeed:abc123', raw, 'manual');
    assert.strictEqual(res.length, PT.SIZE_CAP);
    assert.strictEqual(res.truncated, true);
    assert.strictEqual(fs.readFileSync(PT.textPath(paths, 'indeed:abc123'), 'utf8').length, PT.SIZE_CAP);
    assert.strictEqual(jobs[0].postingText.hash, PT.hashOf(raw.slice(0, PT.SIZE_CAP)));
    const exact = PT.save(paths, jobs, 'indeed:abc123', 'b'.repeat(PT.SIZE_CAP), 'manual');
    assert.strictEqual(exact.truncated, false);
  } finally { cleanup(dir); }
});

test('truncation that splits a surrogate pair drops the lone high surrogate', () => {
  const { paths, jobs, dir } = setup();
  try {
    const raw = 'a'.repeat(PT.SIZE_CAP - 1) + '😀' + 'b';
    const res = PT.save(paths, jobs, 'indeed:abc123', raw, 'manual');
    assert.strictEqual(res.truncated, true);
    assert.strictEqual(res.length, PT.SIZE_CAP - 1);
    const got = PT.get(paths, jobs, 'indeed:abc123');
    assert.ok(got, 'hash matches file on read-back');
    assert.strictEqual(got.text.length, PT.SIZE_CAP - 1);
    assert.strictEqual(got.truncated, true);
  } finally { cleanup(dir); }
});

test('no .tmp file remains after success or failed rename', () => {
  const { paths, jobs, dir } = setup();
  const realRename = fs.renameSync;
  try {
    PT.save(paths, jobs, 'indeed:abc123', 'ok', 'manual');
    const textDir = path.join(paths.jobsDir, 'text');
    assert.deepStrictEqual(fs.readdirSync(textDir).filter(f => f.endsWith('.tmp')), []);
    const before = JSON.stringify(jobs);
    fs.renameSync = () => { throw new Error('boom'); };
    assert.throws(() => PT.save(paths, jobs, 'indeed:abc123', 'different', 'manual'), /boom/);
    fs.renameSync = realRename;
    assert.deepStrictEqual(fs.readdirSync(textDir).filter(f => f.endsWith('.tmp')), []);
    assert.strictEqual(JSON.stringify(jobs), before, 'metadata untouched');
    assert.strictEqual(fs.readFileSync(PT.textPath(paths, 'indeed:abc123'), 'utf8'), 'ok');
  } finally { fs.renameSync = realRename; cleanup(dir); }
});

test('missing file: get returns null; save rewrites it when hash unchanged', () => {
  const { paths, jobs, dir } = setup();
  try {
    const id = 'indeed:abc123';
    assert.strictEqual(PT.get(paths, jobs, id), null, 'no metadata');
    assert.strictEqual(PT.get(paths, jobs, 'nope'), null);
    PT.save(paths, jobs, id, 'body', 'manual');
    fs.unlinkSync(PT.textPath(paths, id));
    assert.strictEqual(PT.get(paths, jobs, id), null);
    const res = PT.save(paths, jobs, id, 'body', 'manual');
    assert.strictEqual(res.changed, false);
    assert.strictEqual(fs.readFileSync(PT.textPath(paths, id), 'utf8'), 'body');
    fs.writeFileSync(PT.textPath(paths, id), 'tampered');
    assert.strictEqual(PT.get(paths, jobs, id), null, 'hash mismatch');
  } finally { cleanup(dir); }
});

test('rejects unknown job, blank text and unknown source without touching disk', () => {
  const { paths, jobs, dir } = setup();
  try {
    assert.throws(() => PT.save(paths, jobs, 'indeed:zzz', 'x', 'manual'), /indeed:zzz/);
    assert.throws(() => PT.save(paths, jobs, 'indeed:abc123', ' \n\t', 'manual'));
    assert.throws(() => PT.save(paths, jobs, 'indeed:abc123', 'x', 'bogus'), /bogus/);
    assert.ok(!fs.existsSync(path.join(paths.jobsDir, 'text')));
    assert.strictEqual(jobs[0].postingText, undefined);
  } finally { cleanup(dir); }
});
