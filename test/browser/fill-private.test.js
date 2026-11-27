// pw.js fillPrivate fills a field from private.js by key, reformats a date, and
// never prints the value; a null key stops with needs-applicant.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const DOB = '1990-05-17';
const PAGE = `<!doctype html><html><body><h1>Identity</h1><form>
  <label for="dob">Date of birth</label><input id="dob" name="dob">
  <label for="ssn">Last 4 of SSN</label><input id="ssn" name="ssn">
</form></body></html>`;

test('fillPrivate: date format, value never printed, null key stops', { skip }, async (t) => {
  const repo = await H.makeRepo({
    privateData: { dateOfBirth: DOB, ssnLast4: null, accounts: {} },
    jobs: [{ jobId: 'indeed:fp1', board: 'indeed', nativeId: 'fp1', title: 'Clerk', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/id': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:fp1']);
  assert.equal((await pw('goto', `${server.origin}/id`)).json.ok, true);

  const r = await pw('fillPrivate', 'Date of birth', 'dateOfBirth', '--format', 'MM/DD/YYYY');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  assert.equal(r.json.value, '(private.js dateOfBirth)');
  assert.ok(!r.stdout.includes(DOB), 'fillPrivate printed the YYYY-MM-DD value');
  assert.ok(!r.stdout.includes('05/17/1990'), 'fillPrivate printed the formatted value');

  // The next scan hides the formatted value too.
  const scan = await pw('scan');
  assert.equal(scan.json.fields.find(f => f.id === 'dob').value, '[redacted]');
  assert.ok(!scan.stdout.includes('05/17/1990') && !scan.stdout.includes(DOB), 'scan printed the date of birth');

  // The formatted value really landed in the field (read it straight from the page).
  const { chromium } = require('playwright');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${repo.port}`);
  try {
    const page = browser.contexts()[0].pages().find(p => p.url().endsWith('/id'));
    assert.equal(await page.inputValue('#dob'), '05/17/1990');
  } finally { await browser.close(); }

  // A null key stops without filling.
  const nul = await pw('fillPrivate', 'Last 4 of SSN', 'ssnLast4');
  assert.equal(nul.status, 3, nul.stdout);
  assert.equal(nul.json.stop, 'needs-applicant');
  assert.ok(nul.json.error.includes('ssnLast4'));
});

test('fillPrivate refuses on an unfamiliar site until it is confirmed', { skip }, async (t) => {
  const job = { jobId: 'mwejobs:fp2', board: 'mwejobs', nativeId: 'fp2', title: 'Clerk', company: 'Acme',
    status: 'applying:reached-ats', url: 'about:blank', ats: { url: 'http://127.0.0.1/apply', unfamiliar: true } };
  const repo = await H.makeRepo({ privateData: { dateOfBirth: DOB, accounts: {} }, jobs: [job] });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/id': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'mwejobs:fp2']);
  assert.equal((await pw('goto', `${server.origin}/id`)).json.ok, true);
  const r = await pw('fillPrivate', 'Date of birth', 'dateOfBirth');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'unfamiliar-site');
  assert.match(r.json.error, /jobs\.js annotate mwejobs:fp2 --site-confirmed yes/);
  assert.ok(!r.stdout.includes(DOB));
  const jobsFile = require('path').join(repo.dir, 'jobs', 'jobs.json');
  require('fs').writeFileSync(jobsFile, JSON.stringify([{ ...job, siteConfirmed: 'yes' }]));
  const ok = await pw('fillPrivate', 'Date of birth', 'dateOfBirth');
  assert.equal(ok.json.ok, true, ok.stdout + ok.stderr);
});
