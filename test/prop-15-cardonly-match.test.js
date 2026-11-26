// Feature: posting-text-screening, Property 15: A matching rule under card-only input still flags with its quote
// **Validates: Requirements 8.4**
const test = require('node:test');
const assert = require('node:assert');
const clearance = require('../scripts/filters/clearance');

const ITERATIONS = 200;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

// Trigger phrases that ACTIVE_PAT matches exactly (the match equals the phrase).
const TRIGGERS = [
  'day one', 'day-one', 'upon hire', 'at time of hire', 'at the time of hire',
  'existing clearance', 'required to start', 'must currently hold', 'must currently possess',
  'requires an active', 'require an active', 'clearance is required', 'TS/SCI',
];
// Neutral filler words: none contain a clearance cue.
const FILLER = ['software', 'engineer', 'remote', 'team', 'build', 'data', 'Acme', 'Corp', 'Baltimore', 'senior', 'python', 'cloud', 'support'];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');
const mutateCase = s => (rnd(2) ? s : (rnd(2) ? s.toUpperCase() : s.toLowerCase()));

test('Property 15: card-only text containing a trigger phrase is flagged with that phrase as a quote', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const phrase = mutateCase(pick(TRIGGERS));
    const parts = [words(1 + rnd(3)), words(1 + rnd(3)), words(1 + rnd(3))];
    parts[rnd(3)] += ' ' + phrase + ' ' + words(rnd(3));
    const job = { jobId: 'x:' + i, title: parts[0], company: parts[1], location: parts[2] };
    const scannedText = parts.join(' | ');
    const out = clearance.classify({ job, scannedText, cardOnly: true, truncated: false, options: {} });
    assert.strictEqual(out.verdict, 'flagged', `not flagged: ${scannedText}`);
    assert.ok(Array.isArray(out.evidence) && out.evidence.length >= 1);
    const q = out.evidence[0].quote;
    assert.ok(scannedText.includes(q), `quote not a substring: ${q}`);
    assert.strictEqual(q.toLowerCase(), phrase.toLowerCase(), `quote ${q} != phrase ${phrase}`);
  }
});
