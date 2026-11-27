// pw.js saveFixture on a local page holding the fixture applicant's name, email, phone,
// street and board username: the staged files (mode 600, in applicants/<id>/fixtures-staging/)
// contain none of them, the output prints counts only, and nothing lands in test/fixtures/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const PERSONAL = ['Robin', 'Quill', 'robin.quill@example.org', '410-555-0199', '12 Fixture Lane', 'rquill77'];
const PAGE = `<!doctype html><html><head><title>Job Search Results</title><meta name="csrf-token" content="tok123"></head><body>
<div id="topmenu">Welcome, Robin Quill <a href="#">Sign Out</a></div>
<p>Email: robin.quill@example.org · Phone: 410-555-0199 · 12 Fixture Lane · user rquill77</p>
<form><input name="q" value="robin.quill@example.org"><textarea>Robin's note</textarea></form>
<script>window.secret = 'tok123';</script>
<div class="JCard" id="JCard_901"><div class="JCardHeader2">Analyst</div><div class="JCardEmployer">Acme</div>
  <div class="JCardOccArea">Analysts - Laurel, MD</div><div class="JCardDescription">Ask for Robin Quill at 410-555-0199.</div>
  <a href="/vosnet/jobbanks/jobdetails.aspx?enc=abc">View Full Details</a></div>
</body></html>`;

const listing = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

test('pw.js saveFixture stages a scrubbed copy and prints counts only', { skip }, async t => {
  const realFixtures = path.join(H.REPO, 'test', 'fixtures', 'boards');
  const before = listing(realFixtures);
  const server = await H.startServer({ '/results': PAGE });
  const repo = await H.makeRepo({
    profile: { firstName: 'Robin', lastName: 'Quill', email: 'robin.quill@example.org', phone: '410-555-0199',
      address: { street: '12 Fixture Lane', city: 'Laurel', state: 'MD' } },
    env: { MWE_USERNAME: 'rquill77', MWE_PASSWORD: 'Secret-Pass-1' },
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });

  const go = await H.runScript(repo.root, 'pw.js', ['goto', `${server.origin}/results?session=abc123`]);
  assert.equal(go.status, 0, go.stdout + go.stderr);
  const r = await H.runScript(repo.root, 'pw.js', ['saveFixture', 'demo-results', '--board', 'mwejobs']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.ok, true, r.stdout);
  assert.deepEqual(r.json.files, ['demo-results.html', 'demo-results.meta.json', 'demo-results.cards.json']);
  assert.equal(r.json.staged, path.join('applicants', 'fixture', 'fixtures-staging'));
  assert.equal(r.json.cardsParsed, 1);
  assert.equal(Object.values(r.json.residual).reduce((a, b) => a + b, 0), 0, JSON.stringify(r.json.residual));
  assert.match(r.json.hint, /A person must review/);
  for (const v of [...PERSONAL, 'Secret-Pass-1']) assert.ok(!r.stdout.includes(v), `output has ${v}`);

  const staged = path.join(repo.dir, 'fixtures-staging');
  for (const f of r.json.files) {
    const file = path.join(staged, f);
    const text = fs.readFileSync(file, 'utf8');
    for (const v of PERSONAL) assert.ok(!text.includes(v), `${f} has ${v}`);
    assert.ok(!text.includes('tok123') && !text.includes('abc123'), `${f} has a token`);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600, f);
  }
  const html = fs.readFileSync(path.join(staged, 'demo-results.html'), 'utf8');
  assert.match(html, /Welcome, Applicant Applicant/);
  assert.match(html, /applicant@example\.com/);
  assert.doesNotMatch(html, /<script/i);
  const meta = JSON.parse(fs.readFileSync(path.join(staged, 'demo-results.meta.json'), 'utf8'));
  assert.equal(meta.url, `${server.origin}/results`);
  assert.equal(meta.board, 'mwejobs');
  const cards = JSON.parse(fs.readFileSync(path.join(staged, 'demo-results.cards.json'), 'utf8'));
  assert.equal(cards[0].nativeId, '901');
  assert.match(cards[0].cardText, /Ask for Applicant Applicant at \(555\) 555-0100/);

  assert.ok(!fs.existsSync(path.join(repo.root, 'test')), 'saveFixture wrote under test/');
  assert.deepEqual(listing(realFixtures), before, 'test/fixtures/boards changed');

  const bad = await H.runScript(repo.root, 'pw.js', ['saveFixture', '../escape']);
  assert.equal(bad.json.ok, false);
  assert.match(bad.json.error, /usage: pw\.js saveFixture/);
});
