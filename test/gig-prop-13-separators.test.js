// Feature: gig-and-spam-filter, Property 13: Separator and case variants of a phrase match identically, and the quote preserves the original text
// **Validates: Requirements 12.1, 12.2, 12.3, 12.4**
const test = require('node:test');
const assert = require('node:assert');
const GigData = require('../scripts/lib/gig-data');

const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const ITERATIONS = 150;
const SEPARATORS = [' ', '-', '\\-', '\u00a0'];
const MARK = '\u0001'; // stands for a word separator that came from a plain space in a source
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

const FILLER = [
  'software', 'engineer', 'remote', 'team', 'build', 'data', 'senior', 'python', 'cloud',
  'support', 'nurse', 'accountant', 'Baltimore', 'benefits', 'health', 'reports',
  'customers', 'manage', 'analysis',
];
const words = n => Array.from({ length: n }, () => pick(FILLER)).join(' ');

// Concrete gig-wording samples (word separators are MARK) per filter, mirroring
// the wording lists in scripts/filters/<id>.js.
const GIG_SAMPLES = {
  'ai-training-gig': [
    `data${MARK}annotation, paid per${MARK}task`,
    `prompt${MARK}writing for per${MARK}project work`,
    `model${MARK}evaluation, pay per${MARK}item`,
    `ai${MARK}training and per${MARK}task rates`,
  ],
  'gig-marketplace': [
    `bid on${MARK}projects`, `bidding${MARK}on${MARK}tasks`, `claim${MARK}tasks`,
    `claim${MARK}available${MARK}tasks`, `sign${MARK}up${MARK}as${MARK}an${MARK}independent${MARK}freelancer`,
    `sign${MARK}up${MARK}as${MARK}a${MARK}provider`, `freelance${MARK}marketplace`,
  ],
  'recruiter-spam': [
    `talent${MARK}pool`, `future${MARK}openings`, `future${MARK}opening`,
    `general${MARK}resumes${MARK}collection`, `general${MARK}application${MARK}submission`,
    `no${MARK}specific${MARK}role`, `no${MARK}specific${MARK}position${MARK}yet`,
  ],
};

// One concrete string for a data-file phrase source; plain spaces become MARK.
function sampleMill(src) {
  let s = src.replace(/ /g, MARK);
  s = s.replace(/\(([^()|]*)\)\?/g, (_, g) => (rnd(2) ? g : ''));
  s = s.replace(/(.)\?/g, (_, c) => (rnd(2) ? c : ''));
  s = s.replace(/\\s\*/g, () => pick(['', ' ', '  ']));
  s = s.replace(/\[:\\s\]/g, () => pick([':', ' ']));
  s = s.replace(/\\s/g, ' ');
  return s;
}

const randomCase = s => Array.from(s, c => (rnd(2) ? c.toUpperCase() : c.toLowerCase())).join('');
// Render with one separator per gap (random) and random letter casing.
const render = (marked, seps, cased) => {
  const out = marked.split(MARK).reduce((acc, part, i) => (i === 0 ? part : acc + seps[(i - 1) % seps.length] + part), '');
  return cased ? randomCase(out) : out;
};
const gapCount = marked => marked.split(MARK).length - 1;

function check(id, filter, marked, kind, i) {
  const gaps = Math.max(1, gapCount(marked));
  const pay = rnd(2) ? '$25/hr' : null;
  const before = `${words(rnd(6))}. `;
  const after = ` .${pay ? ` Pay ${pay}.` : ''} ${words(rnd(6))}`;
  const job = { jobId: `x:${i}`, title: words(2), company: 'Acme Corp', location: words(1) };
  const classify = phrase => filter.classify({
    job, scannedText: `${before}${phrase}${after}`, cardOnly: false, truncated: false, options: {},
  });

  const baseline = classify(render(marked, [' '], false));
  const expectVerdict = kind === 'mill' ? (pay ? 'unverified' : 'flagged') : 'unverified';
  assert.strictEqual(baseline.verdict, expectVerdict, `${id}: baseline for "${marked}"`);
  const rulesOf = out => out.evidence.map(e => e.rule).join(',');
  assert.ok(rulesOf(baseline).length > 0);

  const variants = [
    SEPARATORS.map(s => render(marked, [s], false)),                              // each separator, plain case
    SEPARATORS.map(s => render(marked, [s], true)),                               // each separator, random case
    [render(marked, Array.from({ length: gaps }, () => pick(SEPARATORS)), true)], // mixed separators per gap
  ].flat();
  for (const phrase of variants) {
    const scannedText = `${before}${phrase}${after}`;
    const out = classify(phrase);
    assert.strictEqual(out.verdict, baseline.verdict, `${id}: verdict differs for ${JSON.stringify(phrase)}`);
    assert.strictEqual(rulesOf(out), rulesOf(baseline), `${id}: rules differ for ${JSON.stringify(phrase)}`);
    for (const item of out.evidence) {
      assert.ok(scannedText.includes(item.quote), `${id}: quote ${JSON.stringify(item.quote)} not copied from ${JSON.stringify(scannedText)}`);
    }
    const wording = out.evidence.find(e => e.rule === 'strong-mill-wording' || /-wording$/.test(e.rule));
    assert.ok(wording, `${id}: no wording evidence for ${JSON.stringify(phrase)}`);
    if (phrase.includes('\\-')) {
      // A mill phrase's quote is exactly the phrase; gig samples may add a
      // second phrase, so check the backslash survives in the quote(s).
      assert.ok(out.evidence.some(e => e.quote.includes('\\-')), `${id}: backslash lost in quotes for ${JSON.stringify(phrase)}`);
    }
    if (kind === 'mill') assert.strictEqual(wording.quote, phrase, `${id}: mill quote must equal scanned phrase`);
  }
}

for (const id of FILTER_IDS) {
  test(`Property 13: ${id} mill phrases match identically across separators and case`, () => {
    const filter = require(`../scripts/filters/${id}`);
    const sources = GigData.load()[id].millPhrases;
    assert.ok(sources.length > 0);
    for (let i = 0; i < ITERATIONS; i++) {
      check(id, filter, sampleMill(pick(sources)), 'mill', i);
    }
  });

  test(`Property 13: ${id} gig wording matches identically across separators and case`, () => {
    const filter = require(`../scripts/filters/${id}`);
    for (let i = 0; i < ITERATIONS; i++) {
      check(id, filter, pick(GIG_SAMPLES[id]), 'gig', i);
    }
  });
}
