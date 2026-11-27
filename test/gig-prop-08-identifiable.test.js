// Feature: gig-and-spam-filter, Property 8: Gig wording without a denylist or mill hit is `unverified`, never `flagged`, and names the gig rule
// **Validates: Requirements 3.3, 3.7, 4.4**
const test = require('node:test');
const assert = require('node:assert');
const GigData = require('../scripts/lib/gig-data');

const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];
const FILLER = ['software', 'engineer', 'remote', 'team', 'build', 'data', 'senior', 'python', 'cloud',
  'nurse', 'Baltimore', 'benefits', 'full-time', 'health', 'reports', 'customers', 'café', 'Zoë'];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');
// One gig-wording sample per filter (each matches that filter's own gig regex only).
const CASES = {
  'ai-training-gig': { rule: 'ai-training-gig-wording', gig: () => `${pick(['AI training', 'data annotation', 'model evaluation', 'prompt writing'])} ${pick(['', 'work paid'])} per ${pick(['task', 'project', 'item'])}` },
  'gig-marketplace': { rule: 'gig-marketplace-wording', gig: () => pick(['bid on projects', 'bidding on tasks', 'claim available tasks', 'claim tasks', 'sign up as an independent provider', 'sign up as a freelancer', 'freelance marketplace']) },
  'recruiter-spam': { rule: 'recruiter-spam-wording', gig: () => pick(['talent pool', 'future opening', 'future openings', 'general resume collection', 'general applications submission', 'no specific role', 'no specific position at this time']) },
};
const COMPANIES = ['Acme Corp', 'Northwind Health', 'Globex LLC', 'Initech Inc', 'Umbrella Systems', undefined, null, '', '   '];

for (const [id, c] of Object.entries(CASES)) {
  test(`Property 8: ${id} gig wording without denylist/mill hit is unverified with the gig rule`, () => {
    const filter = require(`../scripts/filters/${id}`);
    for (let i = 0; i < ITERATIONS; i++) {
      const company = pick(COMPANIES);
      const job = { jobId: `x:${i}`, title: words(2), location: words(1) };
      if (company !== undefined) job.company = company;
      const gigText = c.gig();
      const scannedText = [words(1 + rnd(5)), gigText, words(rnd(5))].join(pick([' ', '. ', '\n']));
      // Guard the generator: no mill phrase, no denylist, no pay structure.
      assert.strictEqual(GigData.matchMillPhrase(id, scannedText), null, scannedText);
      assert.strictEqual(GigData.isDenylisted(id, job, {}), false);
      const out = filter.classify({
        job, scannedText, cardOnly: rnd(2) === 0, truncated: rnd(2) === 0, options: {},
      });
      assert.strictEqual(out.verdict, 'unverified', `${id}: got ${out.verdict} for: ${scannedText}`);
      assert.notStrictEqual(out.verdict, 'flagged');
      assert.ok(out.evidence.length >= 1);
      const rules = out.evidence.map(e => e.rule);
      assert.ok(rules.includes(c.rule), `${id}: rules ${rules} for: ${scannedText}`);
      assert.ok(!rules.includes('denylisted-company') && !rules.includes('strong-mill-wording'), rules.join());
    }
  });
}
