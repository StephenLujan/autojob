'use strict';
// Validates: Requirements 1.3, 1.4, 1.5, 1.8, 9.5
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSkills } = require('../scripts/lib/applicant');

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rint = (n) => Math.floor(Math.random() * n);

const GOOD_NAMES = ['Python', 'Forklift', 'Customer service', 'x'];
const BAD_NAMES = ['', '   ', null, undefined, 42, {}, []];
const GOOD_YEARS = [null, 0, 0.25, 1, 7.5, 30];
const BAD_YEARS = [-1, -0.5, NaN, Infinity, '3', undefined, true, {}];
const GOOD_LAST = [null, 'present', '2021', '2021-06', '1999', '2030-12'];
const BAD_LAST = ['21', '2021-6', '2021-06-01', 'Present', '', 'now', 2021, undefined, 'present ', '2021/06'];

function genEntry() {
  const e = { name: pick(GOOD_NAMES), years: pick(GOOD_YEARS), lastUsed: pick(GOOD_LAST) };
  let malformed = false;
  if (Math.random() < 0.4) { e.name = pick(BAD_NAMES); malformed = true; }
  if (Math.random() < 0.4) { e.years = pick(BAD_YEARS); malformed = true; }
  if (Math.random() < 0.4) { e.lastUsed = pick(BAD_LAST); malformed = true; }
  return { e, malformed };
}

const named = (problems, i) => problems.some((p) => p.includes(`skills.paid[${i}]`));

// Feature: skills-split-setup, Property 1
test('Property 1: problems name exactly the malformed paid entries', () => {
  for (let iter = 0; iter < 200; iter++) {
    const n = rint(8);
    const gen = Array.from({ length: n }, genEntry);
    const problems = validateSkills({ skills: { paid: gen.map((g) => g.e), other: [] } });
    gen.forEach((g, i) => {
      assert.equal(named(problems, i), g.malformed, `iter ${iter} index ${i}: ${JSON.stringify(g.e)}`);
    });
    for (const p of problems) {
      const m = /skills\.paid\[(\d+)\]/.exec(p);
      assert.ok(m && Number(m[1]) < n, `unexpected problem: ${p}`);
    }
  }
});

test('valid block and empty paid array give no problems', () => {
  assert.deepEqual(validateSkills({ skills: { paid: [{ name: 'Python', years: 3, lastUsed: 'present' }], other: [] } }), []);
  assert.deepEqual(validateSkills({ skills: { paid: [], other: [] } }), []);
});

test('years 0.25 is valid', () => {
  assert.deepEqual(validateSkills({ skills: { paid: [{ name: 'A', years: 0.25, lastUsed: null }] } }), []);
});

test('lastUsed accepted forms', () => {
  for (const lastUsed of ['2021', '2021-06', 'present', null]) {
    assert.deepEqual(validateSkills({ skills: { paid: [{ name: 'A', years: 1, lastUsed }] } }), [], String(lastUsed));
  }
});

test('lastUsed rejected forms', () => {
  for (const lastUsed of ['21', '2021-6', '2021-06-01', 'Present']) {
    const problems = validateSkills({ skills: { paid: [{ name: 'A', years: 1, lastUsed }] } });
    assert.ok(named(problems, 0), lastUsed);
  }
});
