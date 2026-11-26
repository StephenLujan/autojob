'use strict';
// Property 14 (filter half): incomplete scope never reads as clean.
// **Validates: Requirements 7.4, 8.3, 8.5**
const test = require('node:test');
const assert = require('node:assert');
const clearance = require('../scripts/filters/clearance');

const WORDS = ['build', 'test', 'engineer', 'team', 'python', 'java', 'deploy', 'cloud', 'data', 'report',
  'remote', 'senior', 'support', 'manager', 'design', 'sales', 'nurse', 'driver', 'analyst', 'store'];
const LOCATIONS = ['Denver, CO', 'Austin, TX', 'Portland, OR', 'Remote', 'Boston, MA', ''];
const SOURCES = ['indeed', 'mwejobs', 'linkedin', 'feed'];
const ITER = 150;

const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const phrase = (min, max) => Array.from({ length: min + rnd(max - min + 1) }, () => pick(WORDS)).join(' ');

function randomInput() {
  const title = phrase(1, 4);
  const body = phrase(0, 30);
  return {
    job: { id: 'x:' + rnd(1e6), title, location: pick(LOCATIONS), source: pick(SOURCES), sourceSite: pick(SOURCES) },
    scannedText: body ? `${title}\n${body}` : title,
  };
}

test('no match on card-only input is unverified, never clear', () => {
  for (let i = 0; i < ITER; i++) {
    const r = clearance.classify({ ...randomInput(), cardOnly: true, truncated: false }, {});
    assert.strictEqual(r.verdict, 'unverified');
  }
});

test('no match on truncated input is unverified, never clear', () => {
  for (let i = 0; i < ITER; i++) {
    const truncatedOnly = clearance.classify({ ...randomInput(), cardOnly: false, truncated: true }, {});
    assert.strictEqual(truncatedOnly.verdict, 'unverified');
    const both = clearance.classify({ ...randomInput(), cardOnly: true, truncated: true }, {});
    assert.strictEqual(both.verdict, 'unverified');
  }
});

test('no match on complete input is clear with empty evidence', () => {
  for (let i = 0; i < ITER; i++) {
    const r = clearance.classify({ ...randomInput(), cardOnly: false, truncated: false }, {});
    assert.strictEqual(r.verdict, 'clear');
    assert.deepStrictEqual(r.evidence, []);
  }
});
