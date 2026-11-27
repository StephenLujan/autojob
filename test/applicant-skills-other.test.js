'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSkills } = require('../scripts/lib/applicant');

// Feature: skills-split-setup, Property 2
// Other-skill field validation names exactly the invalid entries.
// **Validates: Requirements 1.6, 1.8, 9.5**

const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];
const str = (n) => 'x'.repeat(n);

const VALID_NOTES = [undefined, null, '', 'short note', str(120)];
const BAD_ENTRIES = [
  () => ({ name: '', note: null }),
  () => ({ name: '   ' }),
  () => ({ name: 42 }),
  () => ({}),
  () => ({ name: 'Cooking', note: str(121) }),
  () => ({ name: 'Cooking', note: 5 }),
  () => ({ name: 'Cooking', note: ['a'] }),
  () => 'a string',
  () => null,
  () => 7,
];

function goodEntry() {
  const e = { name: 'Skill' + rnd(1000) };
  const note = pick(VALID_NOTES);
  if (note !== undefined) e.note = note;
  return e;
}

function problemsFor(problems, i) {
  return problems.filter((p) => p.includes(`skills.other[${i}]`));
}

test('Property 2: problems name exactly the malformed other-skill entries', () => {
  for (let iter = 0; iter < 200; iter++) {
    const len = rnd(8);
    const flags = Array.from({ length: len }, () => Math.random() < 0.4);
    const other = flags.map((bad) => (bad ? pick(BAD_ENTRIES)() : goodEntry()));
    const problems = validateSkills({ skills: { paid: [], other } });
    flags.forEach((bad, i) => {
      const named = problemsFor(problems, i).length;
      if (bad) assert.ok(named > 0, `iter ${iter}: entry ${i} should be flagged: ${JSON.stringify(other[i])}`);
      else assert.equal(named, 0, `iter ${iter}: entry ${i} should be clean: ${JSON.stringify(other[i])}`);
    });
    // No problem refers to an index outside the array.
    for (const p of problems) {
      const m = /skills\.other\[(\d+)\]/.exec(p);
      assert.ok(m && Number(m[1]) < len, `unexpected problem: ${p}`);
    }
  }
});

test('note absent, null, 120 chars are valid', () => {
  const other = [{ name: 'A' }, { name: 'B', note: null }, { name: 'C', note: str(120) }];
  assert.deepEqual(validateSkills({ skills: { other } }), []);
});

test('note of 121 chars is flagged and names the index', () => {
  const problems = validateSkills({ skills: { other: [{ name: 'A' }, { name: 'B', note: str(121) }] } });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /skills\.other\[1\]\.note/);
});

test('empty other array gives no problem', () => {
  assert.deepEqual(validateSkills({ skills: { paid: [], other: [] } }), []);
});
