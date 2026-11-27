// Unit tests for the recruiter-spam filter. classify gets `options` directly (no profile on disk).
// Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.6, 13.1, 13.2, 13.3, 13.4, 13.9, 13.10
const test = require('node:test');
const assert = require('node:assert');
const filter = require('../scripts/filters/recruiter-spam');

const job = { jobId: 'indeed:abc', title: 'Registered Nurse', company: 'Acme Health', location: 'Baltimore, MD' };
const CLEAN = 'Registered nurse needed for our Baltimore clinic. Salary $80,000 a year with benefits.';
const run = (scannedText, extra = {}) => filter.classify({
  job: extra.job || job, scannedText, cardOnly: false, truncated: false, options: extra.options || {}, ...extra.flags,
});

test('flagged: denylisted employer via options.denyCompanies (data denylist is empty)', () => {
  const out = run(CLEAN, { options: { denyCompanies: ['Acme Health'] } });
  assert.strictEqual(out.verdict, 'flagged');
  assert.ok(out.evidence.some(e => e.rule === 'denylisted-company' && e.quote === 'Acme Health'));
});

test('flagged: strong mill phrase, with a quote that appears in the scanned text', () => {
  const text = 'Join us today. Contact us on LINE / Telegram to get started.';
  const out = run(text);
  assert.strictEqual(out.verdict, 'flagged');
  const ev = out.evidence.find(e => e.rule === 'strong-mill-wording');
  assert.ok(ev && ev.quote.length > 0);
  assert.ok(text.includes(ev.quote));
});

test('unverified: talent-pool wording from an identifiable employer', () => {
  const text = 'We are building a talent pool for future openings at our company.';
  const out = run(text);
  assert.strictEqual(out.verdict, 'unverified');
  assert.notStrictEqual(out.verdict, 'flagged');
  const ev = out.evidence.find(e => e.rule === 'recruiter-spam-wording');
  assert.ok(ev && text.includes(ev.quote));
});

test('unverified: mill phrase with a clear pay structure is downgraded', () => {
  const out = run('No interview, start today. Pay is $25 per hour.');
  assert.strictEqual(out.verdict, 'unverified');
  assert.ok(out.evidence.some(e => e.rule === 'clear-pay-structure'));
});

test('clear: ordinary posting', () => {
  const out = run(CLEAN);
  assert.strictEqual(out.verdict, 'clear');
  assert.deepStrictEqual(out.evidence, []);
});

test('unverified: card-only text with no hits', () => {
  assert.strictEqual(run(CLEAN, { flags: { cardOnly: true } }).verdict, 'unverified');
});

test('unverified: truncated text with no hits', () => {
  assert.strictEqual(run(CLEAN, { flags: { truncated: true } }).verdict, 'unverified');
});

test('allowCompanies overrides denyCompanies', () => {
  const out = run(CLEAN, { options: { denyCompanies: ['Acme Health'], allowCompanies: ['acme health'] } });
  assert.strictEqual(out.verdict, 'clear');
});

test('denyCompanies matches despite case and legal-suffix variants', () => {
  const out = run(CLEAN, { options: { denyCompanies: ['ACME HEALTH, Inc.'] } });
  assert.strictEqual(out.verdict, 'flagged');
});

test('denyCompanies for another employer does not flag this one', () => {
  assert.strictEqual(run(CLEAN, { options: { denyCompanies: ['Globex'] } }).verdict, 'clear');
});

test('allowCompanies does not suppress mill wording', () => {
  const out = run('Add our LINE ID: abc123 to apply.', { options: { allowCompanies: ['Acme Health'] } });
  assert.strictEqual(out.verdict, 'flagged');
});
