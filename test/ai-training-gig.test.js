// Unit tests for the ai-training-gig filter. classify is called with `options`
// supplied directly; no applicant profile is read from disk.
// Validates: Requirements 5.1, 5.2, 5.3, 5.4, 13.1, 13.2, 13.3, 13.4, 13.9, 13.10
const test = require('node:test');
const assert = require('node:assert');
const filter = require('../scripts/filters/ai-training-gig');

const job = (company) => ({ jobId: 'indeed:t1', title: 'AI Trainer', company, location: 'Remote' });
const run = (over) => filter.classify({
  job: job('Acme Corp'), scannedText: '', cardOnly: false, truncated: false, options: {}, ...over,
});
const quotesInText = (out, text, job) => out.evidence.forEach(e => {
  const source = e.field === 'company' ? job.company : text;
  assert.ok(source.includes(e.quote), `quote "${e.quote}" not a substring`);
});

test('flags a denylisted employer with a company evidence item', () => {
  const j = job('DataAnnotation');
  const text = 'Help improve AI models. Flexible schedule.';
  const out = run({ job: j, scannedText: text });
  assert.strictEqual(out.verdict, 'flagged');
  const item = out.evidence.find(e => e.rule === 'denylisted-company');
  assert.ok(item);
  assert.strictEqual(item.field, 'company');
  assert.strictEqual(item.quote, 'DataAnnotation');
});

test('flags a mill phrase and quotes the matched text', () => {
  const text = 'Join us. No prior AI experience required. Work from home.';
  const out = run({ scannedText: text });
  assert.strictEqual(out.verdict, 'flagged');
  const item = out.evidence.find(e => e.rule === 'strong-mill-wording');
  assert.ok(item);
  assert.strictEqual(item.quote.toLowerCase(), 'no prior ai experience required');
  quotesInText(out, text, job('Acme Corp'));
});

test('gig wording from an identifiable employer is unverified, not flagged', () => {
  const text = 'We need data annotation help, paid per task, for our product.';
  const out = run({ scannedText: text });
  assert.strictEqual(out.verdict, 'unverified');
  assert.ok(out.evidence.some(e => e.rule === 'ai-training-gig-wording'));
  quotesInText(out, text, job('Acme Corp'));
});

test('mill wording with a clear pay structure is unverified', () => {
  const text = 'No prior AI experience required. Earn $25 per hour on flexible projects.';
  const out = run({ scannedText: text });
  assert.strictEqual(out.verdict, 'unverified');
  assert.ok(out.evidence.some(e => e.rule === 'strong-mill-wording'));
  assert.ok(out.evidence.some(e => e.rule === 'clear-pay-structure'));
  quotesInText(out, text, job('Acme Corp'));
});

test('a normal posting is clear with empty evidence', () => {
  const out = run({ scannedText: 'Accountant. Full-time salaried role with benefits in Baltimore.' });
  assert.deepStrictEqual(out, { verdict: 'clear', evidence: [] });
});

test('card-only input with no match is unverified', () => {
  const out = run({ scannedText: 'Accountant, Baltimore', cardOnly: true });
  assert.strictEqual(out.verdict, 'unverified');
  assert.deepStrictEqual(out.evidence, []);
});

test('truncated input with no match is unverified', () => {
  const out = run({ scannedText: 'Accountant. Full-time salaried role.', truncated: true });
  assert.strictEqual(out.verdict, 'unverified');
  assert.deepStrictEqual(out.evidence, []);
});

test('a salaried machine learning engineer posting is not flagged', () => {
  const text = 'Machine Learning Engineer. Salary $150,000-$180,000 per year. Build and train models, '
    + 'evaluate model performance, full benefits.';
  const out = run({ job: job('Northwind Health'), scannedText: text });
  assert.notStrictEqual(out.verdict, 'flagged');
  assert.strictEqual(out.verdict, 'clear');
  assert.deepStrictEqual(out.evidence, []);
});

test('denyCompanies in options flags an employer not in the data file', () => {
  const j = job('Initech Inc');
  const text = 'Accountant, salaried, full-time.';
  assert.strictEqual(run({ job: j, scannedText: text }).verdict, 'clear');
  const out = run({ job: j, scannedText: text, options: { denyCompanies: ['Initech'] } });
  assert.strictEqual(out.verdict, 'flagged');
  assert.ok(out.evidence.some(e => e.rule === 'denylisted-company'));
});

test('allowCompanies in options overrides a data-file denylist entry', () => {
  const j = job('DataAnnotation');
  const text = 'Accountant, salaried, full-time.';
  assert.strictEqual(run({ job: j, scannedText: text }).verdict, 'flagged');
  const out = run({ job: j, scannedText: text, options: { allowCompanies: ['DataAnnotation'] } });
  assert.notStrictEqual(out.verdict, 'flagged');
  assert.ok(!out.evidence.some(e => e.rule === 'denylisted-company'));
});

test('allowCompanies does not suppress a mill phrase', () => {
  const text = 'No prior AI experience required.';
  const out = run({ job: job('DataAnnotation'), scannedText: text, options: { allowCompanies: ['DataAnnotation'] } });
  assert.strictEqual(out.verdict, 'flagged');
  assert.ok(out.evidence.some(e => e.rule === 'strong-mill-wording'));
});

test('every evidence quote is a substring of the scanned text or the company', () => {
  const j = job('Alignerr');
  const text = 'No prior AI experience required. AI training work paid per task, about $5 per task.';
  const out = run({ job: j, scannedText: text });
  assert.ok(out.evidence.length >= 3);
  quotesInText(out, text, j);
});
