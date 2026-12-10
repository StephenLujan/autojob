// Wall detection with a recheck (scripts/lib/wallcheck.js) and the evidence kept in guard state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../scripts/lib/wallcheck');
const G = require('../scripts/lib/guards');
const Boards = require('../scripts/lib/boards');
process.env.AUTOJOB_WALL_RECHECK_MS = '0';
const indeed = Boards.get('indeed');
const seq = (...reads) => { let n = 0; const f = async () => { f.calls = ++n; return reads[Math.min(n - 1, reads.length - 1)]; }; return f; };
test('a wall that clears after the recheck is not a wall', async () => {
  const read = seq({ title: 'Just a moment...', text: 'Checking your browser' }, { title: 'Agile Developer 4', text: 'Wyetech is hiring.' });
  assert.equal(await W.confirmWall(indeed, read), null);
  assert.equal(read.calls, 2, 'read twice, no third read');
});
test('a wall that persists returns the matched phrase and a snippet', async () => {
  const read = seq({ title: 'Just a moment...', text: 'Checking your browser before accessing indeed.com' });
  const ev = await W.confirmWall(indeed, read);
  assert.equal(ev.phrase, 'just a moment');
  assert.match(ev.snippet, /Checking your browser/);
  assert.ok(ev.snippet.length <= 300);
});
test('only the title and the first 300 characters count', async () => {
  const deep = 'x '.repeat(200) + 'verify you are human';
  assert.equal(W.matchWall(indeed, 'Job', deep), null);
  assert.equal(await W.confirmWall(indeed, seq({ title: 'Job', text: deep })), null);
  assert.equal(W.matchWall(indeed, 'Additional Verification Required', 'body').phrase, 'additional verification required');
  assert.equal(W.matchWall(indeed, 'Job', 'Verify you are human ' + 'x'.repeat(500)).phrase, 'verify you are human');
});
test('the snippet drops emails and long numbers', () => {
  const m = W.matchWall(indeed, 'Just a moment', 'a@b.com 410-555-0199');
  assert.doesNotMatch(m.snippet, /a@b\.com|555/);
});
test('recordWall saves the evidence in the guard file and the stop; no evidence keeps the old shape', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-wallcheck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const paths = { dir, jobsDir: path.join(dir, 'jobs'), env: path.join(dir, '.env') };
  const o = { paths, board: indeed, profile: {}, env: {}, now: Date.now() };
  const r = G.recordWall({ ...o, evidence: { phrase: 'just a moment', snippet: 'Just a moment...' } });
  assert.equal(r.matched, 'just a moment');
  assert.equal(r.snippet, 'Just a moment...');
  assert.match(r.personMustDo, /Look at the Indeed tab/);
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'guard', 'indeed.json'), 'utf8'));
  assert.equal(st.blockedReason, 'wall');
  assert.equal(st.blockedPhrase, 'just a moment');
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-wallcheck-'));
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }));
  const r2 = G.recordWall({ ...o, paths: { dir: dir2, jobsDir: path.join(dir2, 'jobs'), env: path.join(dir2, '.env') } });
  assert.equal(r2.matched, undefined);
});
