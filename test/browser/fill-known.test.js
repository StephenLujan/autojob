// pw.js fillKnown: fills contact, split sponsorship, EEO (decline) and exact-skill
// years; leaves a synonym, an unknown question and a differing prefilled email;
// leaves honeypots blank; clicks no button (URL unchanged). Needs an applying job.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const PAGE = `<!doctype html><html><body><h1>Apply</h1>
<form onsubmit="return false">
  <label for="fn">First name</label><input id="fn" name="firstName">
  <label for="ln">Last name</label><input id="ln" name="lastName">
  <label for="em">Email</label><input id="em" name="email" value="old@wrong.example">
  <fieldset><legend>Do you require sponsorship now?</legend>
    <label><input type="radio" name="spNow" value="y"> Yes</label>
    <label><input type="radio" name="spNow" value="n"> No</label>
  </fieldset>
  <fieldset><legend>Will you require sponsorship in the future?</legend>
    <label><input type="radio" name="spFut" value="y"> Yes</label>
    <label><input type="radio" name="spFut" value="n"> No</label>
  </fieldset>
  <label for="gender">Gender</label>
  <select id="gender" name="gender">
    <option value="">Select</option><option>Male</option><option>Female</option><option>Decline to self-identify</option>
  </select>
  <label for="xl">How many years of Excel experience?</label><input id="xl" name="excelYears">
  <label for="js">How many years of JavaScript experience?</label><input id="js" name="jsYears">
  <label for="why">Why do you want this job?</label><textarea id="why" name="why"></textarea>
  <label for="hp" style="position:absolute;left:-9999px">Leave blank</label>
  <input id="hp" name="honeypot" style="position:absolute;left:-9999px">
  <label><input type="checkbox" id="mk" name="marketing" checked> Email me about other jobs</label>
  <button type="button" id="next" onclick="document.title='CLICKED'">Next</button>
</form></body></html>`;

test('fillKnown fills the knowable, leaves the rest, touches no button', { skip }, async (t) => {
  const repo = await H.makeRepo({
    profile: {
      firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com',
      skills: { paid: [{ name: 'Excel', years: 4 }], other: [] },
      answers: { workAuthStatus: 'authorized', marketingConsent: false },
      policies: { submit: 'approve-each', eeo: 'decline' },
    },
    jobs: [{ jobId: 'indeed:fk1', board: 'indeed', nativeId: 'fk1', title: 'Clerk', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/apply': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:fk1']);
  assert.equal((await pw('goto', `${server.origin}/apply`)).json.ok, true);

  const r = await pw('fillKnown');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  const filledFields = r.json.filled.map(f => f.field.toLowerCase());
  assert.ok(filledFields.some(f => /first name/.test(f)), r.stdout);
  assert.ok(filledFields.some(f => /sponsorship now/.test(f)));
  assert.ok(filledFields.some(f => /sponsorship in the future/.test(f)));
  assert.ok(filledFields.some(f => /gender/.test(f)));
  assert.ok(filledFields.some(f => /excel/.test(f)));
  // Marketing checkbox is unchecked.
  assert.ok(r.json.filled.some(f => /other jobs/i.test(f.field)));
  // Honeypot reported, not filled.
  assert.ok(r.json.honeypots.some(h => /leave blank|honeypot/i.test(h)), JSON.stringify(r.json.honeypots));
  // Left: the JS synonym (no exact paid skill), the essay, and the differing prefilled email.
  const leftFields = r.json.left.map(f => f.field.toLowerCase());
  assert.ok(leftFields.some(f => /javascript/.test(f)), r.stdout);
  assert.ok(leftFields.some(f => /why do you want/.test(f)));
  assert.ok(r.json.left.some(f => /email/i.test(f.field) && /prefilled/.test(f.reason)), r.stdout);

  // Verify the actual DOM: contact filled, sponsorship = No/No, gender = Decline, Excel years = 4, marketing off.
  const scan = await pw('scan');
  const byId = id => scan.json.fields.find(f => f.id === id) || {};
  assert.equal(byId('fn').value, 'Jane');
  assert.equal(byId('em').value, 'old@wrong.example'); // not overwritten
  assert.equal(byId('gender').value, 'Decline to self-identify');
  assert.equal(byId('xl').value, '4');
  // scan leaves out an empty value.
  assert.equal(byId('js').value || '', ''); // synonym left blank
  assert.equal(byId('hp').value || '', ''); // honeypot blank
  const mk = scan.json.fields.find(f => f.id === 'mk');
  assert.equal(mk.checked, false);

  // No button was clicked (title unchanged) and URL did not change.
  const url = await pw('url');
  assert.notEqual(url.json.title, 'CLICKED');
  assert.ok(url.json.url.endsWith('/apply'));
});

// Every label sits in one short container, so each field's surrounding text holds all of them.
const FLAT = `<!doctype html><html><body><h1>Contact</h1><form onsubmit="return false"><div>
  <label for="st">Street</label><input id="st" name="a1">
  <label for="ci">City</label><input id="ci" name="a2">
  <label for="zp">Zip code</label><input id="zp" name="a3">
  <label for="em">Email</label><input id="em" name="a4">
  <label for="ph">Phone</label><input id="ph" name="a5">
  <label for="sa">Please state your salary expectations</label><input id="sa" name="a6">
  <label for="rs">State</label><input id="rs" name="a7">
</div></form></body></html>`;

test('fillKnown on a compact form fills each field from its own label', { skip }, async (t) => {
  const repo = await H.makeRepo({
    profile: {
      firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: '(555) 555-0100',
      address: { street: '1 Main St', city: 'Baltimore', state: 'MD', zip: '21201' },
      answers: { workAuthStatus: 'authorized' }, policies: { submit: 'approve-each', eeo: 'decline' },
    },
    jobs: [{ jobId: 'indeed:fk2', board: 'indeed', nativeId: 'fk2', title: 'Clerk', company: 'Co',
      status: 'applying:reached-ats', url: 'about:blank' }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/flat': FLAT });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', [...args, '--job', 'indeed:fk2']);
  assert.equal((await pw('goto', `${server.origin}/flat`)).json.ok, true);

  const r = await pw('fillKnown');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  assert.ok(r.json.left.some(f => /salary/i.test(f.field)), r.stdout);

  const scan = await pw('scan');
  const val = id => (scan.json.fields.find(f => f.id === id) || {}).value || '';
  assert.deepEqual(
    ['st', 'ci', 'zp', 'em', 'ph', 'sa', 'rs'].map(val),
    ['1 Main St', 'Baltimore', '21201', 'jane@example.com', '(555) 555-0100', '', 'MD'],
  );
});
