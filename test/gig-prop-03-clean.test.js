// Feature: gig-and-spam-filter, Property 3: Clean text is `clear` with full input and `unverified` with partial input
// **Validates: Requirements 2.3, 2.4**
const test = require('node:test');
const assert = require('node:assert');

const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

// Neutral words: no denylisted company, mill phrase, gig wording or pay structure.
const FILLER = [
  'software', 'engineer', 'remote', 'team', 'build', 'data', 'senior', 'python', 'cloud',
  'support', 'nurse', 'accountant', 'Baltimore', 'Annapolis', 'benefits', 'full-time',
  'salary', 'health', 'dental', 'quarterly', 'reports', 'customers', 'manage', 'café',
  'Zoë', 'analysis', 'training', 'model', 'project', 'task', 'per', 'hour', 'talent',
];
const COMPANIES = ['Acme Corp', 'Northwind Health', 'Globex LLC', 'Initech Inc', 'Umbrella Systems', 'Stark Labs'];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');
const mutateCase = s => (rnd(3) === 0 ? s.toUpperCase() : s);

// No sequence of FILLER words can form a cue (e.g. no "pool", "pay", "ai", "annotation", "$").
const SAFE_JOINERS = ['. ', ', ', ' | ', '\n', ' - '];
function cleanText() {
  const parts = Array.from({ length: 1 + rnd(5) }, () => mutateCase(words(1 + rnd(8))));
  return parts.reduce((acc, p, i) => (i ? acc + pick(SAFE_JOINERS) + p : p), '');
}

function load(id) {
  return require(`../scripts/filters/${id}`);
}

const MODES = [
  { name: 'full', cardOnly: false, truncated: false, verdict: 'clear' },
  { name: 'card-only', cardOnly: true, truncated: false, verdict: 'unverified' },
  { name: 'truncated', cardOnly: false, truncated: true, verdict: 'unverified' },
  { name: 'card-only and truncated', cardOnly: true, truncated: true, verdict: 'unverified' },
];

for (const id of FILTER_IDS) {
  for (const mode of MODES) {
    test(`Property 3: ${id} clean ${mode.name} text is ${mode.verdict} with empty evidence`, () => {
      const filter = load(id);
      for (let i = 0; i < ITERATIONS; i++) {
        const job = { jobId: `x:${i}`, title: words(2), company: pick(COMPANIES), location: words(1) };
        const scannedText = cleanText();
        const out = filter.classify({
          job, scannedText, cardOnly: mode.cardOnly, truncated: mode.truncated, options: {},
        });
        assert.strictEqual(out.verdict, mode.verdict, `${id}/${mode.name}: got ${out.verdict} for: ${scannedText}`);
        assert.deepStrictEqual(out.evidence, [], `${id}/${mode.name}: evidence not empty for: ${scannedText}`);
      }
    });
  }
}
