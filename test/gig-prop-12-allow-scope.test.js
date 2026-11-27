// Feature: gig-and-spam-filter, Property 12: `allowCompanies` never suppresses a Strong_Mill_Wording match
// **Validates: Requirements 9.6**
const test = require('node:test');
const assert = require('node:assert');
const GigData = require('../scripts/lib/gig-data');

const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

const FILLER = [
  'software', 'engineer', 'remote', 'team', 'build', 'data', 'senior', 'python', 'cloud',
  'support', 'nurse', 'accountant', 'Baltimore', 'benefits', 'full-time', 'health',
  'reports', 'customers', 'manage', 'analysis', 'project', 'task',
];
const COMPANIES = ['Acme Corp', 'Northwind Health', 'Globex LLC', 'Initech Inc', 'Umbrella Systems'];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');

// Produce one concrete string matching a data-file phrase source. Handles the
// constructs the data file uses: (x )?, ,?, \s*, [:\s], \s, and plain text.
function sample(src) {
  let s = src;
  s = s.replace(/\(([^()|]*)\)\?/g, (_, g) => (rnd(2) ? g : ''));
  s = s.replace(/(.)\?/g, (_, c) => (rnd(2) ? c : ''));
  s = s.replace(/\\s\*/g, () => pick(['', ' ', '  ']));
  s = s.replace(/\[:\\s\]/g, () => pick([':', ' ']));
  s = s.replace(/\\s/g, ' ');
  s = s.replace(/\\\\/g, '\\');
  return s;
}
const mutateCase = s => {
  const r = rnd(3);
  return r === 0 ? s.toUpperCase() : r === 1 ? s[0].toUpperCase() + s.slice(1) : s;
};

for (const id of FILTER_IDS) {
  test(`Property 12: ${id} allowCompanies employer with mill wording is still flagged`, () => {
    const filter = require(`../scripts/filters/${id}`);
    const sources = GigData.load()[id].millPhrases;
    const compiled = sources.map(p => GigData.compilePhrase(p, id));
    assert.ok(sources.length > 0);
    for (let i = 0; i < ITERATIONS; i++) {
      const k = rnd(sources.length);
      const phrase = mutateCase(sample(sources[k]));
      assert.ok(compiled[k].test(phrase), `sample "${phrase}" must match its source "${sources[k]}"`);
      const scannedText = `${words(rnd(8))}. ${phrase}. ${words(rnd(8))}`;
      const company = pick(COMPANIES);
      const allow = rnd(2) ? [company] : [company.toUpperCase(), pick(COMPANIES)];
      if (!allow.some(a => a.toLowerCase() === company.toLowerCase())) allow.push(company);
      const job = { jobId: `x:${i}`, title: words(2), company, location: words(1) };
      const out = filter.classify({
        job, scannedText, cardOnly: rnd(2) === 0, truncated: rnd(2) === 0, options: { allowCompanies: allow },
      });
      assert.strictEqual(out.verdict, 'flagged', `${id}: got ${out.verdict} for: ${scannedText}`);
      const item = out.evidence.find(e => e.rule === 'strong-mill-wording');
      assert.ok(item, `${id}: no strong-mill-wording evidence for: ${scannedText}`);
      assert.ok(scannedText.includes(item.quote), `${id}: quote "${item.quote}" not in text`);
      assert.ok(compiled.some(re => re.test(item.quote)), `${id}: quote "${item.quote}" matches no mill phrase`);
      assert.ok(!out.evidence.some(e => e.rule === 'clear-pay-structure'));
    }
  });
}
