// Feature: posting-text-screening, Property 6: Retrieval never trusts an unverifiable file
// Validates: Requirements 6.1, 6.2, 6.4
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');

const ITERATIONS = 150;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz ABC\n\t0123456789:/\\é☃';
function rnd(n) { return Math.floor(Math.random() * n); }
function randText() {
  const len = 1 + rnd(300);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[rnd(ALPHABET.length)];
  return s.trim() ? s : 'x' + s;
}
function randJobId() {
  const boards = ['indeed', 'mwejobs', 'linkedin'];
  return `${boards[rnd(boards.length)]}:${randText().replace(/\s/g, '_').slice(0, 20)}`;
}

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prop6-'));
  const paths = { jobsDir: root, jobs: path.join(root, 'jobs.json') };
  const jobId = randJobId();
  const jobs = [{ jobId, title: 't', status: 'new' }, { jobId: 'other:1', status: 'new' }];
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
  return { root, paths, jobId, jobs };
}

test('Property 6: get returns null for absent/mismatched files and the text for matching ones', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const { root, paths, jobId, jobs } = setup();
    try {
      // No metadata at all: null, even if a stray file exists.
      assert.strictEqual(PostingText.get(paths, jobs, jobId), null);
      fs.mkdirSync(path.dirname(PostingText.textPath(paths, jobId)), { recursive: true });
      fs.writeFileSync(PostingText.textPath(paths, jobId), randText());
      assert.strictEqual(PostingText.get(paths, jobs, jobId), null);
      fs.unlinkSync(PostingText.textPath(paths, jobId));

      // Unknown jobId: null.
      assert.strictEqual(PostingText.get(paths, jobs, 'nope:' + rnd(1000)), null);

      // Matching file: returns the stored text.
      const text = randText();
      const r = PostingText.save(paths, jobs, jobId, text, 'manual');
      const got = PostingText.get(paths, jobs, jobId);
      assert.ok(got);
      assert.strictEqual(got.text, text);
      assert.strictEqual(got.length, r.length);
      assert.strictEqual(got.truncated, false);
      assert.strictEqual(got.hash, PostingText.hashOf(text));

      // Hash mismatch (corruption / stale file): null, no throw.
      const file = PostingText.textPath(paths, jobId);
      let other = randText();
      if (other === text) other += 'z';
      fs.writeFileSync(file, other);
      assert.strictEqual(PostingText.get(paths, jobs, jobId), null);

      // Absent file with metadata present: null, no throw.
      fs.unlinkSync(file);
      assert.strictEqual(PostingText.get(paths, jobs, jobId), null);

      // Restoring the matching content makes it trusted again.
      fs.writeFileSync(file, text);
      const again = PostingText.get(paths, jobs, jobId);
      assert.ok(again);
      assert.strictEqual(again.text, text);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});
