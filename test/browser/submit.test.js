// pw.js submit gate: refuses wrong status, a CAPTCHA frame, no/old screenshot,
// no/stale approval; succeeds after review screenshot + approve; sets
// submitted-unconfirmed before clicking; a second submit refuses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const APPLY = `<!doctype html><html><body><h1>Apply</h1><form onsubmit="return false">
  <label for="fn">First name</label><input id="fn" name="firstName">
  <button type="button" id="send" onclick="document.body.innerHTML='<h1>Thank you for applying</h1>'">Submit application</button>
</form></body></html>`;
const CAPTCHA = `<!doctype html><html><body><h1>Verify</h1>
  <iframe src="/recaptcha" title="captcha"></iframe>
  <button type="button" id="send">Submit application</button>
</body></html>`;

test('submit gate: refusals, then success; submitted-unconfirmed before click', { skip }, async (t) => {
  const repo = await H.makeRepo({ profile: { policies: { submit: 'approve-each', eeo: 'decline' } } });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({
    '/apply': APPLY, '/captcha': CAPTCHA, '/recaptcha': '<!doctype html><html><body>captcha</body></html>',
  });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });

  const jobsFile = path.join(repo.dir, 'jobs', 'jobs.json');
  fs.writeFileSync(jobsFile, JSON.stringify([
    { jobId: 'indeed:s1', board: 'indeed', nativeId: 's1', title: 'Clerk', company: 'Co', status: 'applying:form-filled', url: `${server.origin}/apply` },
    { jobId: 'indeed:s2', board: 'indeed', nativeId: 's2', title: 'Other', company: 'Co', status: 'shortlisted', url: 'about:blank' },
  ], null, 2));

  const pw = (...a) => H.runScript(repo.root, 'pw.js', a);
  const jcmd = (...a) => H.runScript(repo.root, 'jobs.js', a);

  // Wrong status: a shortlisted job cannot be submitted.
  const ws = await pw('submit', 'indeed:s2', 'Submit application');
  assert.equal(ws.status, 3, ws.stdout + ws.stderr);
  assert.equal(ws.json.stop, 'wrong-status');

  assert.equal((await pw('goto', `${server.origin}/apply`)).json.ok, true);

  // No review screenshot yet -> needs-screenshot.
  const noShot = await pw('submit', 'indeed:s1', 'Submit application');
  assert.equal(noShot.status, 3, noShot.stdout);
  assert.equal(noShot.json.stop, 'needs-screenshot');

  // A CAPTCHA frame -> captcha (checked before the screenshot).
  assert.equal((await pw('goto', `${server.origin}/captcha`)).json.ok, true);
  const cap = await pw('submit', 'indeed:s1', 'Submit application');
  assert.equal(cap.status, 3, cap.stdout + cap.stderr);
  assert.equal(cap.json.stop, 'captcha');

  // Back to the real form.
  assert.equal((await pw('goto', `${server.origin}/apply`)).json.ok, true);
  const shot = await pw('screenshot', '--review', 'indeed:s1');
  assert.equal(shot.json.ok, true, shot.stdout);

  // Screenshot but no approval -> needs-approval (approve-each).
  const noAppr = await pw('submit', 'indeed:s1', 'Submit application');
  assert.equal(noAppr.status, 3, noAppr.stdout);
  assert.equal(noAppr.json.stop, 'needs-approval');

  // jobs.js review prints plain text; approve records the OK.
  const review = await jcmd('review', 'indeed:s1');
  assert.ok(/Application: Clerk at Co/.test(review.stdout), review.stdout);
  assert.ok(/Submit policy: approve-each/.test(review.stdout), review.stdout);
  const appr = await jcmd('approve', 'indeed:s1', '--note', 'go ahead');
  assert.equal(appr.json.ok, true, appr.stdout + appr.stderr);

  // Change an answer after approval -> stale approval. Re-screenshot first so the
  // screenshot check passes and the approval check is what fires.
  const fill = await pw('fill', '^First name', 'Jane', '--job', 'indeed:s1', '--source', 'profile');
  assert.equal(fill.json.ok, true, fill.stdout);
  await pw('screenshot', '--review', 'indeed:s1');
  const stale = await pw('submit', 'indeed:s1', 'Submit application');
  assert.equal(stale.status, 3, stale.stdout);
  assert.equal(stale.json.stop, 'needs-approval');
  assert.match(stale.json.error, /answers changed after the approval \(1 new entry\)/);

  // Re-approve, then submit succeeds.
  const appr2 = await jcmd('approve', 'indeed:s1', '--note', 'ok now');
  assert.equal(appr2.json.ok, true, appr2.stdout + appr2.stderr);

  // A button that isn't on the page: nothing clicked, status and approval unchanged.
  const missing = await pw('submit', 'indeed:s1', 'Send it now');
  assert.equal(missing.json.ok, false, missing.stdout + missing.stderr);
  assert.equal(missing.json.clicked, false);
  assert.match(missing.json.error, /No button "Send it now" on this page\. Nothing was clicked/);
  const unchanged = JSON.parse(fs.readFileSync(jobsFile, 'utf8')).find(j => j.jobId === 'indeed:s1');
  assert.equal(unchanged.status, 'applying:form-filled');
  assert.ok(unchanged.approvals && unchanged.approvals.submit, 'the approval was used up');
  const missingCss = await pw('submit', 'indeed:s1', '--css', '#nope');
  assert.match(missingCss.json.error, /No element matching #nope/);

  const ok = await pw('submit', 'indeed:s1', 'Submit application');
  assert.equal(ok.json.ok, true, ok.stdout + ok.stderr);
  assert.equal(ok.json.looksSubmitted, true, ok.stdout);
  assert.equal(ok.json.status, 'submitted-unconfirmed');
  const after = JSON.parse(fs.readFileSync(jobsFile, 'utf8')).find(j => j.jobId === 'indeed:s1');
  assert.equal(after.status, 'submitted-unconfirmed', 'set before the click and left there');
  assert.equal(after.approvals && after.approvals.submit, undefined, 'approval cleared after one use');

  // A second submit refuses (already clicked).
  const again = await pw('submit', 'indeed:s1', 'Submit application');
  assert.equal(again.status, 3, again.stdout);
  assert.equal(again.json.stop, 'wrong-status');
});

const CONSENT = `<!doctype html><html><body><h1>Apply</h1><form onsubmit="return false">
  <label for="fn">First name</label><input id="fn" name="firstName">
  <label><input type="checkbox" id="bg"> I authorize a background check</label>
  <button type="button" id="send" onclick="document.body.innerHTML='<h1>Thank you for applying</h1>'">Submit application</button>
</form></body></html>`;

test('under autonomous, a consent ticked with check needs the applicant\'s OK', { skip }, async (t) => {
  const repo = await H.makeRepo({ profile: { policies: { submit: 'autonomous', eeo: 'decline' } } });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/apply': CONSENT });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  fs.writeFileSync(path.join(repo.dir, 'jobs', 'jobs.json'), JSON.stringify([
    { jobId: 'indeed:c1', board: 'indeed', nativeId: 'c1', title: 'Clerk', company: 'Co', status: 'applying:form-filled', url: `${server.origin}/apply` },
  ], null, 2));
  const pw = (...a) => H.runScript(repo.root, 'pw.js', a);
  const jcmd = (...a) => H.runScript(repo.root, 'jobs.js', a);

  assert.equal((await pw('goto', `${server.origin}/apply`)).json.ok, true);
  assert.equal((await pw('fill', '^First name', 'Jane', '--job', 'indeed:c1', '--source', 'profile')).json.ok, true);
  const tick = await pw('check', 'I authorize a background check', '--job', 'indeed:c1', '--source', 'applicant');
  assert.equal(tick.json.ok, true, tick.stdout + tick.stderr);
  assert.equal(tick.json.checked, true);
  assert.equal((await pw('screenshot', '--review', 'indeed:c1')).json.ok, true);

  const noOk = await pw('submit', 'indeed:c1', 'Submit application');
  assert.equal(noOk.status, 3, noOk.stdout + noOk.stderr);
  assert.equal(noOk.json.stop, 'needs-approval');

  const review = await jcmd('review', 'indeed:c1');
  assert.ok(review.stdout.includes('I authorize a background check: checked (from applicant)'), review.stdout);
  assert.match(review.stdout, /Needs your OK:\n- I authorize a background check/);
  assert.ok(!/Needs your OK:[\s\S]*First name/.test(review.stdout), 'a plain field listed under Needs your OK');

  assert.equal((await jcmd('approve', 'indeed:c1', '--note', 'yes, authorize it')).json.ok, true);
  const ok = await pw('submit', 'indeed:c1', 'Submit application');
  assert.equal(ok.json.ok, true, ok.stdout + ok.stderr);
  assert.equal(ok.json.looksSubmitted, true);
});
