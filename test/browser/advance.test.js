// pw.js advance: a two-step page advances; a page with an empty required field
// returns not-advanced with the error text; a blind repeat is refused; after a
// fill it may advance again; a submit-like target is refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

// Step 1: a required field + a Continue button that only advances the heading
// (changing #h to "Step 2") when the field is non-empty.
const STEP = `<!doctype html><html><body>
<h1 id="h">Step 1</h1>
<form onsubmit="return false">
  <label for="nm">Full legal name</label><input id="nm" name="nm" required>
  <span class="error" id="err" style="display:none">Full legal name is required</span>
  <button type="button" id="cont" onclick="if(document.getElementById('nm').value){document.getElementById('h').textContent='Step 2';}else{document.getElementById('err').style.display='block';}">Continue</button>
  <button type="button" id="send">Submit application</button>
</form></body></html>`;

test('advance: not-advanced, repeat-advance, then advances after a fill', { skip }, async (t) => {
  const repo = await H.makeRepo({
    jobs: [{ jobId: 'indeed:adv1', board: 'indeed', nativeId: 'adv1', title: 'Clerk', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/step': STEP });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:adv1']);
  const go = await pw('goto', `${server.origin}/step`);
  assert.equal(go.json && go.json.ok, true, go.stdout + go.stderr);

  // Empty required field: does not advance.
  const first = await pw('advance', 'Continue');
  assert.equal(first.status, 3, first.stdout + first.stderr);
  assert.equal(first.json.stop, 'not-advanced');
  assert.ok(first.json.errors.some(e => /required/i.test(e)) || first.json.requiredEmpty.length, first.stdout);

  // A blind repeat (nothing answered since) is refused.
  const repeat = await pw('advance', 'Continue');
  assert.equal(repeat.status, 3, repeat.stdout);
  assert.equal(repeat.json.stop, 'repeat-advance');

  // Fill the field (an answer entry is logged), then advance succeeds.
  const fill = await pw('fill', 'Full legal name', 'Jane Q Clerk', '--source', 'profile');
  assert.equal(fill.json.ok, true, fill.stdout);
  const ok = await pw('advance', 'Continue');
  assert.equal(ok.json.ok, true, ok.stdout + ok.stderr);
  assert.equal(ok.json.advanced, true);
  assert.equal(ok.json.heading, 'Step 2');
});

test('advance refuses a submit-like target', { skip }, async (t) => {
  const repo = await H.makeRepo({
    jobs: [{ jobId: 'indeed:adv2', board: 'indeed', nativeId: 'adv2', title: 'Clerk', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/step': STEP });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:adv2']);
  assert.equal((await pw('goto', `${server.origin}/step`)).json.ok, true);
  const r = await pw('advance', 'Submit application');
  assert.equal(r.status, 3, r.stdout);
  assert.equal(r.json.stop, 'submit-like');
});
