// pw.js refuses, before clicking, a final Submit, an AI-use attestation, an EEO
// non-decline choice under policies.eeo=decline, and a signature fill under
// policies.typedSignature=ask. "Next" and acknowledgment boxes still work.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const PAGE = `<!doctype html><html><body>
<h1>Application</h1>
<form onsubmit="return false">
  <button type="button" id="next" onclick="document.title='nexted'">Next</button>
  <button type="button" id="submit" onclick="document.title='SUBMITTED'">Submit application</button>

  <label><input type="checkbox" id="ai"> I will not use AI tools to complete this application</label>
  <label><input type="checkbox" id="ack"> I have read and understood the notice</label>

  <fieldset>
    <legend>Gender</legend>
    <label><input type="radio" name="gender" id="g-f" value="female"> Female</label>
    <label><input type="radio" name="gender" id="g-m" value="male"> Male</label>
    <label><input type="radio" name="gender" id="g-d" value="decline"> Decline to self-identify</label>
  </fieldset>

  <label for="sig">Signature</label><input id="sig" name="signature">
  <label for="name">First name</label><input id="name" name="firstName">
</form></body></html>`;

// A page that strips the tripwire tag as soon as it is set, so the check can't read the target.
const SHY = `<!doctype html><html><head><title>shy</title></head><body>
<button type="button" id="pay" onclick="document.title='PAID'">Pay now</button>
<script>new MutationObserver(ms => ms.forEach(m => m.target.removeAttribute('data-autojob-tw')))
  .observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-autojob-tw'] });</script>
</body></html>`;

// A "Submit application" button that renders 4 s after load (single-page ATS review steps do this).
const LATE = `<!doctype html><html><head><title>late</title></head><body><div id="slot"></div>
<script>setTimeout(() => { document.getElementById('slot').innerHTML =
  '<button type="button" id="late" onclick="document.title=\\'SUBMITTED\\'">Submit application</button>'; }, 4000);</script>
</body></html>`;

test('tripwires refuse submit/AI/EEO/signature; Next and acknowledgment work', { skip }, async (t) => {
  const repo = await H.makeRepo({
    profile: { policies: { submit: 'approve-each', eeo: 'decline', typedSignature: 'ask' } },
    jobs: [{ jobId: 'indeed:tw1', board: 'indeed', nativeId: 'tw1', title: 'Barista', company: 'Cafe',
      status: 'applying:form-filled', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/apply': PAGE, '/shy': SHY, '/late': LATE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:tw1']);

  // clickReal waits for a late-rendered target and checks it before clicking.
  assert.equal((await pw('goto', `${server.origin}/late`)).json.ok, true);
  const late = await pw('clickReal', '#late');
  assert.equal(late.status, 3, late.stdout + late.stderr);
  assert.equal(late.json.stop, 'submit-like');
  assert.equal((await pw('url')).json.title, 'late', 'the late Submit was clicked');

  // Fail closed: when the target can't be read back, nothing is clicked.
  assert.equal((await pw('goto', `${server.origin}/shy`)).json.ok, true);
  const shy = await pw('click', 'Pay now');
  assert.equal(shy.json.ok, false, shy.stdout + shy.stderr);
  assert.match(shy.json.error, /Could not check the target before acting.*Nothing was done/);
  assert.equal((await pw('url')).json.title, 'shy', 'the button was clicked');

  const go = await pw('goto', `${server.origin}/apply`);
  assert.equal(go.json && go.json.ok, true, go.stdout + go.stderr);

  const submit = await pw('click', 'Submit application');
  assert.equal(submit.status, 3, submit.stdout + submit.stderr);
  assert.equal(submit.json.stop, 'submit-like');

  const ai = await pw('check', 'I will not use AI tools');
  assert.equal(ai.status, 3, ai.stdout);
  assert.equal(ai.json.stop, 'ai-attestation');

  const eeo = await pw('selectRadio', 'Gender', 'Male');
  assert.equal(eeo.status, 3, eeo.stdout);
  assert.equal(eeo.json.stop, 'eeo-policy');
  // Clicking the radio's label chooses it too, so it is refused the same way.
  const eeoLabel = await pw('click', 'Male');
  assert.equal(eeoLabel.status, 3, eeoLabel.stdout);
  assert.equal(eeoLabel.json.stop, 'eeo-policy');
  const eeoExact = await pw('clickExact', 'Female');
  assert.equal(eeoExact.json.stop, 'eeo-policy', eeoExact.stdout);
  const eeoCss = await pw('clickSelector', 'label:has(#g-m)');
  assert.equal(eeoCss.json.stop, 'eeo-policy', eeoCss.stdout);

  const sig = await pw('fill', '^Signature', 'Jane Q Applicant');
  assert.equal(sig.status, 3, sig.stdout);
  assert.equal(sig.json.stop, 'signature');

  // Allowed: Next, the acknowledgment box, the decline EEO option, a plain field.
  const next = await pw('click', 'Next');
  assert.equal(next.json.ok, true, next.stdout);
  assert.equal(next.json.clicked, 'Next');

  const ack = await pw('check', 'I have read and understood');
  assert.equal(ack.json.ok, true, ack.stdout);
  assert.equal(ack.json.checked, true);

  // The decline option's label may be clicked; the click is logged as the Gender answer.
  const declineLabel = await pw('click', 'Decline to self-identify');
  assert.equal(declineLabel.json.ok, true, declineLabel.stdout);

  const decline = await pw('selectRadio', 'Gender', 'Decline to self-identify');
  assert.equal(decline.json.ok, true, decline.stdout);

  const name = await pw('fill', '^First name', 'Jane');
  assert.equal(name.json.ok, true, name.stdout);

  // The page's title shows neither the submit handler nor nothing-clicked error ran.
  const title = await pw('url');
  assert.notEqual(title.json.title, 'SUBMITTED');
  assert.equal(title.json.title, 'nexted');

  // Refusals and the allowed answers were written to the answers log.
  const logFile = require('node:path').join(repo.dir, 'jobs', 'answers', 'indeed%3Atw1.json');
  const entries = JSON.parse(fs.readFileSync(logFile, 'utf8'));
  assert.ok(entries.some(e => e.kind === 'refusal' && e.action === 'click'), 'submit refusal logged');
  assert.ok(entries.some(e => e.kind === 'answer' && e.action === 'check' && e.field && /have read/i.test(e.field)));
  assert.ok(entries.some(e => e.kind === 'action' && e.field === 'Next'));
  assert.ok(entries.some(e => e.kind === 'answer' && e.action === 'click' && e.field === 'Gender' && e.value === 'Decline to self-identify'), 'label click logged as an answer');
  assert.ok(!entries.some(e => e.kind === 'answer' && /^(?:fe)?male$/i.test(String(e.value))), 'a refused EEO choice was logged as an answer');
});
