// scripts/lib/redact.js: which values count as secrets, and how they are hidden.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../scripts/lib/redact');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redact-'));
  const appEnv = path.join(dir, 'app.env');
  const rootEnv = path.join(dir, 'root.env');
  const privateFile = path.join(dir, 'private.js');
  fs.writeFileSync(appEnv, [
    "ATS_USERNAME='jane.doe.user'",
    "ATS_PASSWORD='Hunter2-Pass!'",
    "ATS_PASSWORD_JOBAPS_MD='Other#Secret9'",
    'SHORT_TOKEN=abc',
  ].join('\n'));
  fs.writeFileSync(rootEnv, "GOOGLE_MAPS_API_KEY='AIzaFakeKey123456'\nCHROME_PATH=/usr/bin/chrome\n");
  fs.writeFileSync(privateFile, `module.exports = {
    dateOfBirth: '1990-04-12', ssnLast4: '4321', lastNameAtBirth: 'Smithers', pin: 98765,
    nested: { motherMaiden: 'Quartermaine' },
    accounts: { jobapsMaryland: { userId: 'janeportal2020' } },
  };\n`);
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return R.secretValues({ envFiles: [appEnv, rootEnv], privateFile });
}

test('secretValues keeps secret-looking .env keys and private.js leaves', () => {
  const s = fixture();
  for (const v of ['Hunter2-Pass!', 'Other#Secret9', 'AIzaFakeKey123456', '1990-04-12', '4321', 'Smithers', '98765', 'Quartermaine']) {
    assert.ok(s.has(v), `missing ${v}`);
  }
});

test('usernames, non-secret keys, short values and the accounts subtree are not secrets', () => {
  const s = fixture();
  for (const v of ['jane.doe.user', '/usr/bin/chrome', 'abc', 'janeportal2020']) {
    assert.ok(!s.has(v), `${v} should not be a secret`);
  }
});

test('redactValue hides an exact password and text containing a long secret', () => {
  const s = fixture();
  assert.strictEqual(R.redactValue('Hunter2-Pass!', s), R.REDACTED);
  assert.strictEqual(R.redactValue('my pw is Hunter2-Pass! ok', s), R.REDACTED);
  assert.strictEqual(R.redactValue('born Smithers family', s), R.REDACTED);
});

test('short secrets are hidden only on an exact match', () => {
  const s = fixture();
  assert.strictEqual(R.redactValue('4321', s), R.REDACTED);
  assert.strictEqual(R.redactValue('98765', s), R.REDACTED);
  assert.strictEqual(R.redactValue('Suite 4321, Main St', s), 'Suite 4321, Main St');
  assert.strictEqual(R.redactValue('zip 98765-1111', s), 'zip 98765-1111');
});

test('ordinary values and usernames pass through', () => {
  const s = fixture();
  assert.strictEqual(R.redactValue('jane.doe.user', s), 'jane.doe.user');
  assert.strictEqual(R.redactValue('janeportal2020', s), 'janeportal2020');
  assert.strictEqual(R.redactValue('', s), '');
  assert.strictEqual(R.redactValue(null, s), null);
});

test('redactFields maps only the value of each field', () => {
  const s = fixture();
  const out = R.redactFields([{ name: 'a', value: 'Quartermaine' }, { name: 'b', value: 'hello' }], s);
  assert.deepStrictEqual(out, [{ name: 'a', value: R.REDACTED }, { name: 'b', value: 'hello' }]);
});

test('a private.js date is hidden in the spellings fillPrivate --format can type', () => {
  const s = fixture();
  for (const v of ['04/12/1990', '4/12/1990', '04-12-1990', '12/04/1990', '19900412', '1990/04/12', '04.12.1990']) {
    assert.strictEqual(R.redactValue(v, s), R.REDACTED, v);
  }
  assert.strictEqual(R.redactValue('born 04/12/1990', s), R.REDACTED);
  assert.deepStrictEqual(R.dateVariants('not a date'), []);
  // An .env value that looks like a date gets no variants (only private.js dates do).
  assert.strictEqual(R.redactValue('05/06/2020', s), '05/06/2020');
});

test('secretValues tolerates missing files', () => {
  const s = R.secretValues({ envFiles: ['/nonexistent/.env', undefined], privateFile: '/nonexistent/private.js' });
  assert.strictEqual(s.size, 0);
});
