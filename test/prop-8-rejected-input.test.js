// Feature: posting-text-screening, Property 8: Rejected input leaves stored state untouched
// Validates: Requirements 2.4, 2.5
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');

const ITERATIONS = 150;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz ABC\n\t0123456789:/\\é☃';
const WS = [' ', '\t', '\n', '\r', '\u00a0', '\u2003', '\u3000', '\ufeff'];
const SOURCES = ['pw-read', 'manual', 'feed'];
function rnd(n) { return Math.floor(Math.random() * n); }
function randText() {
  const len = 1 + rnd(300);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[rnd(ALPHABET.length)];
  return s.trim() ? s : 'x' + s;
}
function randBlank() {
  const len = rnd(40); // includes the empty string
  let s = '';
  for (let i = 0; i < len; i++) s += WS[rnd(WS.length)];
  return s;
}
function randJobId() {
  const boards = ['indeed', 'mwejobs', 'linkedin'];
  return `${boards[rnd(boards.length)]}:${randText().replace(/\s/g, '_').slice(0, 20)}`;
}
function snapshot(paths) {
  const dir = path.join(paths.jobsDir, 'text');
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).sort().map(f => [f, fs.readFileSync(path.join(dir, f)).toString('hex')])
    : [];
  return { jobsJson: fs.readFileSync(paths.jobs, 'utf8'), files };
}

test('Property 8: blank text or unknown jobId throws and changes nothing', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prop8-'));
    const paths = { jobsDir: root, jobs: path.join(root, 'jobs.json') };
    try {
      const jobId = randJobId();
      const jobs = [{ jobId, title: 't', status: 'new' }, { jobId: 'other:1', status: 'new' }];
      if (rnd(2)) jobs.push({ jobId, title: 'dup', status: 'new' });
      fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
      // Half the iterations start from existing stored text, half from none.
      if (rnd(2)) PostingText.save(paths, jobs, jobId, randText(), SOURCES[rnd(3)]);
      const before = snapshot(paths);
      const metaBefore = JSON.stringify(jobs);

      // Blank text for a known jobId.
      assert.throws(() => PostingText.save(paths, jobs, jobId, randBlank(), SOURCES[rnd(3)]));
      assert.deepStrictEqual(snapshot(paths), before);
      assert.strictEqual(JSON.stringify(jobs), metaBefore);

      // Valid text for an unknown jobId: error names the jobId.
      const missing = `nope:${randText().replace(/\s/g, '_').slice(0, 15)}`;
      assert.throws(
        () => PostingText.save(paths, jobs, missing, randText(), SOURCES[rnd(3)]),
        e => e.message.includes(missing));
      assert.deepStrictEqual(snapshot(paths), before);
      assert.strictEqual(JSON.stringify(jobs), metaBefore);
      assert.ok(!fs.existsSync(PostingText.textPath(paths, missing)));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});
