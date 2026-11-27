// Feature: gig-and-spam-filter, Property 6: `flagged` occurs only via the denylist or Strong_Mill_Wording rules
// **Validates: Requirements 3.6, 4.1, 4.3, 6.4, 7.5, 11.1, 11.2**
const test = require('node:test');
const assert = require('node:assert');
const GigData = require('../scripts/lib/gig-data');

const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

const FILLER = [
  'software', 'engineer', 'remote', 'team', 'build', 'senior', 'python', 'cloud', 'support',
  'nurse', 'Baltimore', 'benefits', 'salary', 'health', 'quarterly', 'reports', 'customers',
];
// Gig wording for every filter, plus employment-type wording. None is a mill phrase.
const GIG_WORDING = [
  'AI training work, paid at a rate per task', 'data annotation paid per project',
  'model evaluation with a rate per item', 'prompt writing, $12 per item',
  'bid on projects', 'bidding on tasks', 'claim available tasks', 'claim tasks',
  'sign up as an independent contractor', 'sign up as a freelancer', 'freelance marketplace',
  'join our talent pool', 'future openings', 'future opening', 'general resume collection',
  'general applications submission', 'no specific role', 'no specific position yet',
];
const PAY = ['$25/hr', '$20-$30 per hour', '$5 per task', '$500 per project', '$2 per item', '$0.10 per word'];
const EMPLOYMENT = [
  'contract position', 'temporary role', 'part-time hours', 'temp-to-hire', 'contract to hire',
  'seasonal temporary', 'part time evenings', '1099 contractor',
];
// None of these is on any denylist (data file or options).
const COMPANIES = ['Acme Corp', 'Northwind Health', 'Globex LLC', 'Initech Inc', 'Umbrella Systems', ''];
const AVOID = ['Acme Corp', 'Globex LLC', 'Initech Inc', 'Stark Labs'];

const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');
const maybeUpper = s => (rnd(3) === 0 ? s.toUpperCase() : s);

function makeText() {
  const parts = [words(1 + rnd(5))];
  for (let i = rnd(4); i >= 0; i--) parts.push(maybeUpper(pick(GIG_WORDING)));
  for (let i = rnd(3); i > 0; i--) parts.push(pick(PAY));
  for (let i = rnd(3); i > 0; i--) parts.push(maybeUpper(pick(EMPLOYMENT)));
  parts.push(words(rnd(5)));
  return parts.sort(() => Math.random() - 0.5).join(pick(['. ', ', ', ' | ', '\n']));
}

for (const id of FILTER_IDS) {
  test(`Property 6: ${id} is never flagged without a denylist or mill match`, () => {
    const filter = require(`../scripts/filters/${id}`);
    let checked = 0;
    for (let i = 0; i < ITERATIONS; i++) {
      const scannedText = makeText();
      const company = pick(COMPANIES);
      const options = rnd(2) ? {} : { allowCompanies: [pick(AVOID)], denyCompanies: ['Some Unrelated Co'] };
      const job = { jobId: `x:${i}`, title: words(2), company, location: words(1) };
      // Precondition of the property: not denylisted and no Strong_Mill_Wording.
      if (GigData.isDenylisted(id, job, options) || GigData.matchMillPhrase(id, scannedText)) continue;
      checked++;
      // The employer may be listed in profile.search.avoid; classify must not depend on it.
      const profile = { search: { avoid: [company], employment: ['full-time'] } };
      const input = {
        job, scannedText, cardOnly: rnd(4) === 0, truncated: rnd(4) === 0, options, profile,
      };
      const out = filter.classify(input);
      assert.notStrictEqual(out.verdict, 'flagged', `${id}: flagged without denylist/mill for company "${company}": ${scannedText}`);
      assert.ok(['clear', 'unverified'].includes(out.verdict), `${id}: unexpected verdict ${out.verdict}`);
      for (const e of out.evidence) {
        assert.notStrictEqual(e.rule, 'denylisted-company');
        assert.notStrictEqual(e.rule, 'strong-mill-wording');
      }
    }
    assert.ok(checked >= 100, `${id}: only ${checked} usable iterations`);
  });
}
