// Unit tests for scripts/filters/clearance.js (posting-text-screening task 6.6)
const test = require('node:test');
const assert = require('node:assert');
const clearance = require('../scripts/filters/clearance');

const run = (scannedText, extra = {}) => clearance.classify({
  job: { jobId: 'indeed:abc', title: 'Software Engineer', ...(extra.job || {}) },
  scannedText,
  cardOnly: false,
  truncated: false,
  options: {},
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'job')),
});

test('flagged posting carries a quote that is an exact substring of the text', () => {
  const text = 'Software Engineer. Candidates must hold an active TS/SCI clearance on day one.';
  const out = run(text);
  assert.strictEqual(out.verdict, 'flagged');
  assert.ok(out.evidence.length > 0);
  for (const e of out.evidence) assert.ok(text.includes(e.quote), `quote not in text: ${e.quote}`);
});

test('complete posting with no clearance language is clear with empty evidence', () => {
  const out = run('Software Engineer. Build web apps with Python and React on a friendly remote team.');
  assert.strictEqual(out.verdict, 'clear');
  assert.deepStrictEqual(out.evidence, []);
});

test('card-only input with no match is unverified with empty evidence', () => {
  const out = run('Software Engineer | Acme Corp | Baltimore, MD', { cardOnly: true });
  assert.strictEqual(out.verdict, 'unverified');
  assert.deepStrictEqual(out.evidence, []);
});

test('non-security "clearance" phrases do not trigger a verdict', () => {
  const out = run('Software Engineer. Support trade clearance and customs clearance systems for our bank.');
  assert.strictEqual(out.verdict, 'clear');
  assert.deepStrictEqual(out.evidence, []);
});
