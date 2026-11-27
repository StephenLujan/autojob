// pw.js scan prints compact output: a 30-field application page stays under 3.5 KB
// (pretty-printed it was about 6.9 KB), one field per line, with buttons capped.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const TEXT = ['First name', 'Last name', 'Preferred name', 'Email address', 'Phone number', 'Address line 1',
  'Address line 2', 'City', 'Postal code', 'LinkedIn profile URL', 'Website or portfolio', 'Current employer',
  'Current job title', 'Desired salary', 'Earliest start date', 'How did you hear about us?',
  'Name of the employee who referred you', 'Years of experience with Python', 'Years of experience with SQL',
  'Notice period (weeks)'];
const SELECTS = ['State', 'Country', 'Highest level of education', 'Are you legally authorized to work in the US?',
  'Will you now or in the future require sponsorship?', 'Gender', 'Veteran status'];
const CHECKS = ['I agree to the privacy notice', 'Send me job alerts', 'I certify that the information is accurate'];

function page() {
  const rows = [];
  TEXT.forEach((l, i) => rows.push(`<label for="q${i}">${l}</label><input id="q${i}" name="question_${i}" type="text">`));
  SELECTS.forEach((l, i) => rows.push(`<label for="s${i}">${l}</label><select id="s${i}" name="select_${i}"><option value="">Select…</option><option>Yes</option><option>No</option></select>`));
  CHECKS.forEach((l, i) => rows.push(`<label><input type="checkbox" id="c${i}" name="check_${i}"> ${l}</label>`));
  const buttons = Array.from({ length: 20 }, (_, i) => `<button type="button">Option ${i + 1}</button>`).join('');
  return `<!doctype html><html><body><h1>Apply: Data Analyst</h1><form>${rows.map(r => `<div>${r}</div>`).join('\n')}</form>${buttons}</body></html>`;
}

test('scan of a 30-field page is under 3.5 KB, one field per line, buttons capped', { skip }, async t => {
  const repo = await H.makeRepo();
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/apply': page() });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const go = await H.runScript(repo.root, 'pw.js', ['goto', `${server.origin}/apply`]);
  assert.equal(go.json && go.json.ok, true, go.stdout + go.stderr);
  const scan = await H.runScript(repo.root, 'pw.js', ['scan']);
  assert.equal(scan.json && scan.json.ok, true, scan.stdout + scan.stderr);
  assert.equal(scan.json.fields.length, 30);
  const bytes = Buffer.byteLength(scan.stdout, 'utf8');
  t.diagnostic(`scan output: ${bytes} bytes`);
  assert.ok(bytes < 3500, `scan output is ${bytes} bytes`);
  // One field per line: the 30 fields are 30 of the lines.
  const fieldLines = scan.stdout.split('\n').filter(l => /^\{"type":/.test(l));
  assert.equal(fieldLines.length, 30, scan.stdout);
  assert.equal(scan.json.buttons.length, 15);
  assert.equal(scan.json.moreButtons, 5);
  const first = scan.json.fields.find(f => f.id === 'q0');
  assert.deepEqual(Object.keys(first).sort(), ['id', 'label', 'name', 'type']);
});
