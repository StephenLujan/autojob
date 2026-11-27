// Feature: gig-and-spam-filter, Property 2: Every evidence quote is an exact substring, and every matched rule is represented
// Validates: Requirements 2.2, 2.5
const test = require('node:test');
const assert = require('node:assert');

const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const chance = () => rnd(2) === 0;

const FILLER = ['alpha', 'beta', 'gamma', 'delta', 'office', 'team', 'remote', 'build', 'great', 'culture', 'apply', 'today', 'manager', 'report', '2024', 'and', 'the', 'with'];

// Per filter: samples that trigger each rule, plus a denylisted company and a non-denied one.
const SPEC = {
  'ai-training-gig': {
    mill: ['unlimited earning potential', 'No prior AI experience required', 'Train the next generation AI', 'no interview, start today'],
    gig: ['AI training work paid per task', 'data annotation, paid per project'],
    deny: ['DataAnnotation', 'Alignerr Inc.'],
    options: {},
  },
  'gig-marketplace': {
    mill: ['Expert Opportunity', 'pay per task', 'UNLIMITED earning potential'],
    gig: ['bid on projects', 'Claim available tasks', 'sign up as an independent freelancer', 'freelance marketplace'],
    deny: ['Twine', 'Ethos LLC'],
    options: {},
  },
  'recruiter-spam': {
    mill: ['LINE / Telegram', 'line id: abc', 'no interview start today'],
    gig: ['talent pool', 'future openings', 'general resume collection', 'no specific role yet'],
    deny: ['Zed Staffing'],
    options: { denyCompanies: ['Zed Staffing'] },
  },
};
const PAY = ['$25/hr', '$20-$30 per hour', '$5 per task', '$500 per project'];

function filler(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(pick(FILLER));
  return out.join(' ');
}

for (const id of Object.keys(SPEC)) {
  test(`Property 2: ${id} evidence quotes are exact substrings, one item per matched rule`, () => {
    const filter = require(`../scripts/filters/${id}.js`);
    const spec = SPEC[id];
    for (let i = 0; i < ITER; i++) {
      const useMill = chance();
      const useGig = chance();
      const usePay = chance();
      const useDeny = chance();
      const parts = [filler(rnd(6))];
      if (useMill) parts.push(pick(spec.mill));
      parts.push(filler(rnd(4)));
      if (useGig) parts.push(pick(spec.gig));
      parts.push(filler(rnd(4)));
      if (usePay) parts.push(pick(PAY));
      parts.push(filler(rnd(6)));
      const scannedText = parts.join(rnd(2) ? ' ' : '\n');
      const company = useDeny ? pick(spec.deny) : 'Acme Widgets';

      const v = filter.classify({
        job: { jobId: 'indeed:x', title: 'T', company },
        scannedText,
        cardOnly: false,
        truncated: false,
        options: spec.options,
      });

      const expected = [];
      if (useDeny) expected.push('denylisted-company');
      if (useMill) expected.push('strong-mill-wording');
      if (useGig) expected.push(`${id}-wording`);
      if (usePay && (useMill || useGig)) expected.push('clear-pay-structure');

      assert.ok(Array.isArray(v.evidence));
      for (const item of v.evidence) {
        assert.ok(typeof item.rule === 'string' && item.rule.length > 0, 'non-empty rule');
        assert.ok(typeof item.quote === 'string' && item.quote.length > 0, 'non-empty quote');
        const haystack = item.field === 'company' ? company : scannedText;
        assert.ok(haystack.includes(item.quote), `quote ${JSON.stringify(item.quote)} not a substring (${item.rule})`);
      }
      const rules = v.evidence.map(e => e.rule);
      assert.strictEqual(new Set(rules).size, rules.length, 'one item per rule');
      assert.deepStrictEqual([...rules].sort(), expected.sort());
    }
  });
}
