'use strict';
// Feature: posting-text-screening, Property 20: The Clearance_Filter's verdict follows the clearance-language ladder
// **Validates: Requirements 11.2, 11.3, 11.4, 11.5**

const test = require('node:test');
const assert = require('node:assert/strict');
const clearance = require('../scripts/filters/clearance.js');

const ITERATIONS = 200;
const ACTIVE_RE = /active.{0,20}(?:secret|clearance|ts\/sci|poly)|day one|upon hire|at time of hire|existing clearance|must currently (?:hold|possess)|clearance is required|requires? an active|ts\/sci/i;

const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];

// Neutral vocabulary: no clearance cues (no secret/poly/cleared/ts/day/hire, etc.).
const WORDS = ['build', 'services', 'APIs', 'team', 'Python', 'testing', 'deploy', 'cloud', 'design',
  'review', 'code', 'agile', 'data', 'pipelines', 'Linux', 'support', 'customers', 'remote', 'benefits', 'growth'];
const filler = () => Array.from({ length: rnd(12) }, () => pick(WORDS)).join(' ');

const ACTIVE_PHRASES = ['Active Secret clearance', 'active security clearance', 'TS/SCI', 'TS/SCI with poly',
  'required on day one', 'clearance required upon hire', 'must currently hold a clearance',
  'requires an active clearance', 'existing clearance', 'clearance is required'];
const OBTAIN_PHRASES = ['able to obtain', 'eligible to obtain', 'ability to obtain a security clearance',
  'willing to undergo a clearance investigation', 'able to obtain a Secret clearance'];
const NON_SECURITY = ['customs clearance', 'trade clearance', 'clearance sale', 'inventory clearance',
  'price clearance', 'Clearance and Collateral Management'];
const CORRIDOR_LOCS = ['Annapolis Junction, MD', 'Fort Meade, MD', 'Hanover, MD', 'Laurel, MD', 'Columbia, MD',
  'Linthicum, MD', 'Chantilly, VA', 'Quantico, VA', 'Herndon, VA'];

function build(phrase) {
  return `${filler()} ${phrase} ${filler()}`.replace(/\s+/g, ' ').trim();
}
function run(job, body, extra = {}) {
  const scannedText = `${job.title}\n${body}`;
  return clearance.classify({ job, scannedText, cardOnly: false, truncated: false, options: {}, ...extra });
}
const baseJob = () => ({ id: 'x:1', title: 'Software Engineer', location: 'Remote' });

test('P20a: active/day-one language gives flagged with a matched quote from the text', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const body = build(pick(ACTIVE_PHRASES));
    const job = baseJob();
    const r = run(job, body);
    assert.equal(r.verdict, 'flagged', body);
    assert.ok(r.evidence.length >= 1);
    for (const e of r.evidence) {
      assert.ok(`${job.title}\n${body}`.includes(e.quote), `quote not in text: ${e.quote}`);
    }
    assert.match(r.evidence[0].quote, ACTIVE_RE);
  }
});

test('P20b: obtain-only language gives unverified with the matched quote', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const body = build(pick(OBTAIN_PHRASES));
    const job = baseJob();
    const r = run(job, body);
    assert.equal(r.verdict, 'unverified', body);
    assert.ok(r.evidence.length >= 1);
    assert.ok(`${job.title}\n${body}`.includes(r.evidence[0].quote));
    assert.match(r.evidence[0].quote, /obtain|undergo/i);
  }
});

test('P20c: non-security "clearance" phrases alone never flag or mark unverified', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const phrases = Array.from({ length: 1 + rnd(3) }, () => pick(NON_SECURITY));
    const body = build(phrases.join(' ' + filler() + ' '));
    const r = run(baseJob(), body);
    assert.equal(r.verdict, 'clear', body);
    assert.deepEqual(r.evidence, []);
  }
});

test('P20d: corridor location or ClearanceJobs source with no clearance text gives unverified with that evidence', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const cardOnly = Math.random() < 0.5;
    const body = filler();
    if (Math.random() < 0.5) {
      const loc = pick(CORRIDOR_LOCS);
      const job = { ...baseJob(), location: loc };
      const r = run(job, body, { cardOnly });
      assert.equal(r.verdict, 'unverified', loc);
      assert.equal(r.evidence.length, 1);
      assert.equal(r.evidence[0].quote, loc);
    } else {
      const source = pick(['clearancejobs', 'ClearanceJobs', 'CLEARANCEJOBS']);
      const job = { ...baseJob(), source };
      const r = run(job, body, { cardOnly });
      assert.equal(r.verdict, 'unverified', source);
      assert.equal(r.evidence.length, 1);
      assert.equal(r.evidence[0].quote, source);
    }
  }
});
