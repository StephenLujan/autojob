// Feature: posting-text-screening, Property 5: A failed write never corrupts existing state
// Validates: Requirements 5.1, 5.2
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');

const ITERATIONS = 150;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz ABC\n\t0123456789:/\\é☃';

function rnd(n) { return Math.floor(Math.random() * n); }
function randText(minLen = 1) {
  const len = minLen + rnd(300);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[rnd(ALPHABET.length)];
  return s.trim() ? s : 'x' + s;
}
function randJobId() {
  const boards = ['indeed', 'mwejobs', 'linkedin'];
  return `${boards[rnd(boards.length)]}:${randText().replace(/\s/g, '_').slice(0, 20)}`;
}
function listDir(dir) { return fs.readdirSync(dir).sort(); }

test('Property 5: failed rename leaves file bytes, metadata and tmp files unchanged', () => {
  const realRename = fs.renameSync;
  const sources = ['pw-read', 'manual', 'feed'];
  for (let i = 0; i < ITERATIONS; i++) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prop5-'));
    const paths = { jobsDir: root, jobs: path.join(root, 'jobs.json') };
    try {
      const jobId = randJobId();
      const jobs = [{ jobId, title: 't', status: 'new' }];
      if (rnd(2)) jobs.push({ jobId, title: 'dup', status: 'new' }); // shared jobId
      jobs.push({ jobId: 'other:1', status: 'new' });
      fs.writeFileSync(paths.jobs, JSON.stringify(jobs));

      // Establish existing state with a successful save.
      const first = randText();
      PostingText.save(paths, jobs, jobId, first, sources[rnd(3)]);

      const file = PostingText.textPath(paths, jobId);
      const bytesBefore = fs.readFileSync(file);
      const metaBefore = JSON.stringify(jobs);
      const jobsFileBefore = fs.readFileSync(paths.jobs);
      const dirBefore = listDir(path.dirname(file));

      // New text that differs, so a write is attempted.
      let next = randText();
      if (next === first) next += 'Z';

      fs.renameSync = () => { throw new Error('simulated rename failure'); };
      try {
        assert.throws(() => PostingText.save(paths, jobs, jobId, next, sources[rnd(3)]), /simulated rename failure/);
      } finally {
        fs.renameSync = realRename;
      }

      assert.deepStrictEqual(listDir(path.dirname(file)), dirBefore, 'no .tmp file remains');
      assert.ok(!listDir(path.dirname(file)).some(f => f.endsWith('.tmp')));
      assert.ok(fs.readFileSync(file).equals(bytesBefore), 'text file bytes unchanged');
      assert.strictEqual(JSON.stringify(jobs), metaBefore, 'in-memory metadata unchanged');
      assert.ok(fs.readFileSync(paths.jobs).equals(jobsFileBefore), 'jobs.json unchanged');
    } finally {
      fs.renameSync = realRename;
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});
