// The answers log the applicant approves: after selectRadio, check, uncheck and
// comboPick with --job, jobs.js review shows each question with its answer (the
// radio's question, not the option; the combobox's label; checked/unchecked).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const pick = `document.getElementById('st').textContent=this.textContent;this.parentNode.style.display='none'`;
const PAGE = `<!doctype html><html><body><h1>Questions</h1><form onsubmit="return false">
  <fieldset><legend>Do you hold a CDL?</legend>
    <label><input type="radio" name="cdl" value="y"> Yes</label>
    <label><input type="radio" name="cdl" value="n"> No</label>
  </fieldset>
  <label><input type="checkbox" id="ack"> I have read and understood the notice</label>
  <label><input type="checkbox" id="nl" checked> Send me the newsletter</label>
  <span id="st-l">State</span>
  <div role="combobox" id="st" aria-labelledby="st-l" aria-controls="st-lb" tabindex="0"
    onclick="document.getElementById('st-lb').style.display='block'">Choose</div>
  <ul role="listbox" id="st-lb" style="display:none">
    <li role="option" onclick="${pick}">Maryland</li>
    <li role="option" onclick="${pick}">Virginia</li>
  </ul>
</form></body></html>`;

test('jobs.js review lists the question and the answer for radios, boxes and comboboxes', { skip }, async (t) => {
  const repo = await H.makeRepo({
    jobs: [{ jobId: 'indeed:al1', board: 'indeed', nativeId: 'al1', title: 'Driver', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/q': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:al1']);
  assert.equal((await pw('goto', `${server.origin}/q`)).json.ok, true);

  const steps = [
    ['selectRadio', 'CDL', 'No', '--source', 'profile.js answers.other'],
    ['check', 'I have read and understood'],
    ['uncheck', 'newsletter'],
    ['comboPick', '#st', 'Maryland'],
  ];
  for (const s of steps) {
    const r = await pw(...s);
    assert.equal(r.json && r.json.ok, true, `${s[0]}: ${r.stdout}${r.stderr}`);
    assert.ok(!Object.keys(r.json).some(k => k.startsWith('_')), `${s[0]} printed an internal key`);
  }

  const review = await H.runScript(repo.root, 'jobs.js', ['review', 'indeed:al1']);
  assert.equal(review.status, 0, review.stdout + review.stderr);
  const lines = review.stdout.split('\n');
  for (const want of [
    'Do you hold a CDL?: No (from profile.js answers.other)',
    'I have read and understood the notice: checked',
    'Send me the newsletter: unchecked',
    'State: Maryland',
  ]) assert.ok(lines.includes(want), `missing "${want}" in:\n${review.stdout}`);
});
