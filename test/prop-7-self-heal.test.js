// Feature: posting-text-screening, Property 7: Save self-heals a missing file when metadata is already current
// Validates: Requirements 6.3
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');
const ITERATIONS = 150;
const int = (n) => Math.floor(Math.random() * n);
const SOURCES = ['pw-read', 'manual', 'feed'];

function makePaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-prop7-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

function randomText() {
  const chars = 'abc XYZ\n:/\\é日本0123';
  let s = 'x'; // never whitespace-only
  for (let i = int(300); i > 0; i--) s += chars[int(chars.length)];
  // Occasionally exceed the cap so the truncated path is covered.
  if (Math.random() < 0.05) s += 'y'.repeat(PostingText.SIZE_CAP);
  return s;
}

test('Property 7: save rewrites a missing file when stored metadata hash already matches', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const paths = makePaths();
    try {
      const jobId = `indeed:h${i}:${int(1e6)}`;
      const jobs = [{ jobId, title: 'T', status: 'new' }];
      if (Math.random() < 0.5) jobs.push({ jobId: `mwejobs:o${i}`, title: 'O', status: 'new' });
      const text = randomText();
      PostingText.save(paths, jobs, jobId, text, SOURCES[int(3)]);

      const file = PostingText.textPath(paths, jobId);
      const before = fs.readFileSync(file, 'utf8');
      const metaBefore = JSON.parse(JSON.stringify(jobs.find(j => j.jobId === jobId).postingText));

      // Remove the file, leaving metadata current.
      fs.unlinkSync(file);
      assert.equal(fs.existsSync(file), false);
      assert.equal(PostingText.get(paths, jobs, jobId), null);

      const res = PostingText.save(paths, jobs, jobId, text, SOURCES[int(3)]);

      assert.equal(res.changed, false, 'hash unchanged');
      assert.equal(fs.existsSync(file), true, 'file recreated');
      assert.equal(fs.readFileSync(file, 'utf8'), before, 'content restored');
      assert.equal(fs.existsSync(`${file}.tmp`), false, 'no tmp left behind');
      const meta = jobs.find(j => j.jobId === jobId).postingText;
      assert.equal(meta.hash, metaBefore.hash);
      assert.equal(meta.textChangedDate, metaBefore.textChangedDate);
      const got = PostingText.get(paths, jobs, jobId);
      assert.ok(got, 'get trusts the healed file');
      assert.equal(got.text, before);
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
