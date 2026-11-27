// scripts/lib/tripwires.js uploadCheck: only documents inside the applicant folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../scripts/lib/tripwires');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tripwires-'));
const dir = path.join(root, 'applicants', 'jane-doe');
const paths = { dir, jobsDir: path.join(dir, 'jobs') };
const write = (rel, text = 'x') => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

const resume = write('applicants/jane-doe/Jane Doe Resume.pdf');
const letter = write('applicants/jane-doe/cover/letter.docx');
write('applicants/jane-doe/.env');
write('applicants/jane-doe/.env.local');
write('applicants/jane-doe/private.js');
write('applicants/jane-doe/profile.js');
write('applicants/jane-doe/notes.md');
write('applicants/jane-doe/chrome-profile/Default/Cookies.txt');
write('applicants/jane-doe/jobs/notes.txt');
write('applicants/jane-doe/guard/indeed.txt');
write('applicants/jane-doe/fixtures-staging/page.txt');
write('applicants/jane-doe/photo.png');
write('applicants/john-doe/resume.pdf');
const outside = write('elsewhere/secret.pdf');
let linked = null;
try { linked = path.join(dir, 'linked.pdf'); fs.symlinkSync(outside, linked); } catch { linked = null; }
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const refusedFor = (file) => {
  const r = T.uploadCheck(file, paths);
  assert.ok(r, `${file} should be refused`);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.stop, 'upload-outside');
  assert.match(r.error, /applicants\/jane-doe\//);
  assert.match(r.personMustDo, /copies it into applicants\/jane-doe\//);
  return r;
};

test('the resume and other documents in the folder may be uploaded', () => {
  assert.strictEqual(T.uploadCheck(resume, paths), null);
  assert.strictEqual(T.uploadCheck(letter, paths), null);
});

test('files outside the applicant folder are refused', () => {
  refusedFor(outside);
  refusedFor(path.join(root, 'applicants', 'john-doe', 'resume.pdf'));
  refusedFor(path.join(dir, '..', '..', 'elsewhere', 'secret.pdf'));
  refusedFor('/etc/hostname');
});

test('a symlink inside the folder pointing outside is refused', { skip: !linked && 'symlinks unavailable' }, () => {
  refusedFor(linked);
});

test('secret and private files are refused', () => {
  for (const name of ['.env', '.env.local', 'private.js', 'profile.js', 'notes.md']) refusedFor(path.join(dir, name));
});

test('chrome-profile, jobs, guard and fixtures-staging are refused', () => {
  for (const rel of ['chrome-profile/Default/Cookies.txt', 'jobs/notes.txt', 'guard/indeed.txt', 'fixtures-staging/page.txt']) {
    refusedFor(path.join(dir, rel));
  }
});

test('non-document extensions are refused', () => {
  const r = refusedFor(path.join(dir, 'photo.png'));
  assert.match(r.error, /\.pdf/);
});

test('missing files and the folder itself are refused', () => {
  refusedFor(path.join(dir, 'nope.pdf'));
  refusedFor(dir);
});
