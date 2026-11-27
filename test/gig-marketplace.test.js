// Unit tests for scripts/filters/gig-marketplace.js. classify() gets `options` directly; no profile on disk.
// Validates: Requirements 6.1, 6.2, 6.3, 6.4, 13.1, 13.2, 13.3, 13.4, 13.9, 13.10
const test = require('node:test');
const assert = require('node:assert');
const filter = require('../scripts/filters/gig-marketplace');

const job = (company = 'Acme Corp') => ({ jobId: 'x:1', title: 'Helper', company, location: 'Baltimore, MD' });
const run = (over = {}) => filter.classify({
  job: job(), scannedText: 'Full-time accountant at a local firm. Benefits included.',
  cardOnly: false, truncated: false, options: {}, ...over,
});

test('flagged: denylisted employer, with company evidence', () => {
  const out = run({ job: job('Twine') });
  assert.strictEqual(out.verdict, 'flagged');
  const ev = out.evidence.find(e => e.rule === 'denylisted-company');
  assert.ok(ev);
  assert.strictEqual(ev.quote, 'Twine');
  assert.strictEqual(ev.field, 'company');
});

test('flagged: mill phrase with a quote that is a substring of the scanned text', () => {
  const scannedText = 'Join us! Expert Opportunity for writers. Apply today.';
  const out = run({ scannedText });
  assert.strictEqual(out.verdict, 'flagged');
  const ev = out.evidence.find(e => e.rule === 'strong-mill-wording');
  assert.ok(ev);
  assert.ok(scannedText.includes(ev.quote), ev.quote);
});

test('unverified: gig wording from an identifiable employer is never flagged', () => {
  const scannedText = 'Bid on projects posted by clients across the platform.';
  const out = run({ scannedText });
  assert.strictEqual(out.verdict, 'unverified');
  const ev = out.evidence.find(e => e.rule === 'gig-marketplace-wording');
  assert.ok(ev);
  assert.ok(scannedText.includes(ev.quote));
  assert.ok(!out.evidence.some(e => e.rule === 'denylisted-company' || e.rule === 'strong-mill-wording'));
});

test('unverified: mill phrase with a clear pay structure is downgraded', () => {
  const scannedText = 'Pay per task work. Earn $5 per task, flexible.';
  const out = run({ scannedText });
  assert.strictEqual(out.verdict, 'unverified');
  const rules = out.evidence.map(e => e.rule);
  assert.ok(rules.includes('strong-mill-wording'));
  assert.ok(rules.includes('clear-pay-structure'));
});

test('clear: ordinary posting with no evidence', () => {
  const out = run();
  assert.strictEqual(out.verdict, 'clear');
  assert.deepStrictEqual(out.evidence, []);
});

test('unverified: card-only text with no hit', () => {
  const out = run({ cardOnly: true });
  assert.strictEqual(out.verdict, 'unverified');
  assert.deepStrictEqual(out.evidence, []);
});

test('unverified: truncated text with no hit', () => {
  const out = run({ truncated: true });
  assert.strictEqual(out.verdict, 'unverified');
  assert.deepStrictEqual(out.evidence, []);
});

test('contract, temporary and part-time postings are not flagged', () => {
  for (const scannedText of [
    'Part-time contract bookkeeper, 20 hours per week, temporary through June.',
    'Temporary seasonal contract role. Part time. $22/hr.',
  ]) {
    const out = run({ scannedText });
    assert.strictEqual(out.verdict, 'clear', scannedText);
    assert.deepStrictEqual(out.evidence, []);
  }
});

test('gig wording matches across separator and case variants', () => {
  const out = run({ scannedText: 'SIGN-UP as a Freelancer today' });
  assert.strictEqual(out.verdict, 'unverified');
});

test('allowCompanies overrides the data-file denylist', () => {
  const out = run({ job: job('Twine'), options: { allowCompanies: ['twine'] } });
  assert.strictEqual(out.verdict, 'clear');
  assert.deepStrictEqual(out.evidence, []);
});

test('denyCompanies adds a flagged employer', () => {
  const out = run({ job: job('Example Gigs LLC'), options: { denyCompanies: ['Example Gigs'] } });
  assert.strictEqual(out.verdict, 'flagged');
  assert.strictEqual(out.evidence[0].rule, 'denylisted-company');
});

test('allowCompanies wins over denyCompanies', () => {
  const out = run({ job: job('Example Gigs'), options: { allowCompanies: ['Example Gigs'], denyCompanies: ['Example Gigs'] } });
  assert.strictEqual(out.verdict, 'clear');
});

test('allowCompanies does not suppress mill wording', () => {
  const out = run({ job: job('Twine'), scannedText: 'Expert opportunity available.', options: { allowCompanies: ['Twine'] } });
  assert.strictEqual(out.verdict, 'flagged');
  assert.ok(out.evidence.some(e => e.rule === 'strong-mill-wording'));
});
