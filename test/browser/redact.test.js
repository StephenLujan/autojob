// pw.js scan/probe/fill never print a password or a private.js value.
const test = require('node:test');
const assert = require('node:assert');
const H = require('./harness');

const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';
const PASSWORD = 'Brw-Test-Pass-7731';
const PRIVATE = 'Quartermaine';

const PAGE = `<!doctype html><html><body><h1>Sign in</h1>
<form>
  <label for="user">Username</label><input id="user" name="user" value="jane.user">
  <label for="pw">Password</label><input id="pw" name="pw" type="password">
  <label for="maiden">Last name at birth</label><input id="maiden" name="maiden" value="${PRIVATE}">
  <label for="other">Other answer</label><input id="other" name="other">
  <span data-hint="${PRIVATE}">Holder ${PRIVATE}</span>
</form></body></html>`;

test('scan, probe and fill output hide secrets', { skip }, async (t) => {
  const repo = await H.makeRepo({ env: { TEST_PASSWORD: PASSWORD }, privateData: { lastNameAtBirth: PRIVATE, accounts: {} } });
  const chrome = await H.startChrome(repo.root, repo.port);
  const server = await H.startServer({ '/login': PAGE });
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });

  const go = await H.runScript(repo.root, 'pw.js', ['goto', `${server.origin}/login`]);
  assert.strictEqual(go.json && go.json.ok, true, go.stdout + go.stderr);

  const fs = await H.runScript(repo.root, 'pw.js', ['fillSecret', '^Password', 'TEST_PASSWORD']);
  assert.strictEqual(fs.json.ok, true, fs.stdout);
  assert.ok(!fs.stdout.includes(PASSWORD));

  const scan = await H.runScript(repo.root, 'pw.js', ['scan']);
  assert.strictEqual(scan.json.ok, true, scan.stdout + scan.stderr);
  assert.ok(!scan.stdout.includes(PASSWORD), 'scan printed the password');
  assert.ok(!scan.stdout.includes(PRIVATE), 'scan printed a private.js value');
  const pw = scan.json.fields.find(f => f.id === 'pw');
  assert.strictEqual(pw.value || '', ''); // scan leaves out an empty value
  assert.strictEqual(pw.masked, true);
  assert.strictEqual(scan.json.fields.find(f => f.id === 'user').value, 'jane.user');

  const fill = await H.runScript(repo.root, 'pw.js', ['fill', '^Other answer', PRIVATE]);
  assert.strictEqual(fill.json.ok, true, fill.stdout);
  assert.ok(!fill.stdout.includes(PRIVATE), 'fill echoed a private.js value');

  const probe = await H.runScript(repo.root, 'pw.js', ['probe', 'Holder']);
  assert.strictEqual(probe.json.ok, true, probe.stdout);
  assert.ok(probe.json.matches.length > 0);
  assert.ok(!probe.stdout.includes(PRIVATE), 'probe printed a private.js value');
});
