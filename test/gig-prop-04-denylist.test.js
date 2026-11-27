// Feature: gig-and-spam-filter, Property 4: Denylisted employer always flags, with a traceable quote
// **Validates: Requirements 3.1**
const test = require('node:test');
const assert = require('node:assert');
const GigData = require('../scripts/lib/gig-data');

const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const ITERATIONS = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

const FILLER = [
  'software', 'engineer', 'remote', 'team', 'build', 'data', 'senior', 'python', 'cloud',
  'support', 'nurse', 'accountant', 'Baltimore', 'benefits', 'salary', 'health', 'quarterly',
];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');
const NAME_PARTS = ['Acme', 'Northwind', 'Globex', 'Initech', 'Umbrella', 'Stark', 'Wayne', 'Hooli', 'Vandelay', 'Zeta'];
const SUFFIXES = ['', '', ' Inc', ' Inc.', ' LLC', ' Ltd', ' Corp.'];

// Raw spelling of the same company: case, surrounding space, punctuation, trailing suffix.
function variant(name) {
  let s = name + pick(SUFFIXES);
  if (rnd(3) === 0) s = s.toUpperCase();
  else if (rnd(3) === 0) s = s.toLowerCase();
  if (rnd(4) === 0) s = '  ' + s + ' ';
  return s;
}
const randomName = () => `${pick(NAME_PARTS)} ${pick(NAME_PARTS)}${rnd(1000)}`;

function load(id) {
  return require(`../scripts/filters/${id}`);
}

for (const id of FILTER_IDS) {
  test(`Property 4: ${id} flags an options.denyCompanies employer with a company evidence item`, () => {
    const filter = load(id);
    for (let i = 0; i < ITERATIONS; i++) {
      const base = randomName();
      const company = variant(base);
      const options = { denyCompanies: [variant(base), randomName()] };
      const job = { jobId: `x:${i}`, title: words(2), company, location: words(1) };
      const scannedText = words(3 + rnd(8));
      const out = filter.classify({
        job, scannedText, cardOnly: rnd(2) === 0, truncated: rnd(2) === 0, options,
      });
      assert.strictEqual(out.verdict, 'flagged', `${id}: company "${company}" not flagged`);
      assert.ok(
        out.evidence.some(e => e.quote === job.company && e.rule === 'denylisted-company' && e.field === 'company'),
        `${id}: missing company evidence for "${company}": ${JSON.stringify(out.evidence)}`,
      );
    }
  });

  test(`Property 4: ${id} flags an employer from the data file denylist`, () => {
    const filter = load(id);
    const entries = GigData.load()[id].denyCompanies;
    if (!entries.length) return; // recruiter-spam: empty data denylist, covered by the options test
    for (let i = 0; i < ITERATIONS; i++) {
      const company = variant(pick(entries));
      const job = { jobId: `x:${i}`, title: words(2), company, location: words(1) };
      const out = filter.classify({
        job, scannedText: words(3 + rnd(8)), cardOnly: rnd(2) === 0, truncated: rnd(2) === 0, options: {},
      });
      assert.strictEqual(out.verdict, 'flagged', `${id}: company "${company}" not flagged`);
      assert.ok(
        out.evidence.some(e => e.quote === job.company && e.rule === 'denylisted-company' && e.field === 'company'),
        `${id}: missing company evidence for "${company}": ${JSON.stringify(out.evidence)}`,
      );
    }
  });
}
