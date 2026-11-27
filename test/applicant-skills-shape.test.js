'use strict';
// Property 3 (skills-split-setup): non-array skills.paid / skills.other is flagged by key; null/absent never is.
// Validates: Requirements 1.7, 1.11, 9.5
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSkills } = require('../scripts/lib/applicant');

const ITER = 200;
const rint = n => Math.floor(Math.random() * n);
const pick = a => a[rint(a.length)];
const rstr = () => Array.from({ length: rint(8) }, () => String.fromCharCode(97 + rint(26))).join('');

function nonArray() {
  return pick([
    () => ({}),
    () => ({ [rstr()]: rstr() }),
    () => rstr(),
    () => rint(1000) - 500,
    () => Math.random() * 100,
    () => Math.random() < 0.5,
  ])();
}

test('non-array paid/other is flagged by key; null/absent never is', () => {
  // Feature: skills-split-setup, Property 3
  for (let i = 0; i < ITER; i++) {
    for (const key of ['paid', 'other']) {
      const otherKey = key === 'paid' ? 'other' : 'paid';
      const skills = { [otherKey]: pick([undefined, null, []]) };
      if (skills[otherKey] === undefined) delete skills[otherKey];
      const state = pick(['nonarray', 'null', 'absent', 'empty']);
      if (state === 'nonarray') skills[key] = nonArray();
      else if (state === 'null') skills[key] = null;
      else if (state === 'empty') skills[key] = [];
      const problems = validateSkills({ skills });
      if (state === 'nonarray') {
        assert.equal(problems.length, 1, JSON.stringify(skills));
        assert.ok(problems[0].includes(`skills.${key}`), problems[0]);
      } else {
        assert.deepEqual(problems, [], JSON.stringify(skills));
      }
    }
  }
});

test('examples: paid as object, string, number are flagged', () => {
  for (const v of [{}, 'Excel', 5]) {
    const p = validateSkills({ skills: { paid: v, other: [] } });
    assert.equal(p.length, 1);
    assert.match(p[0], /skills\.paid/);
  }
  const p = validateSkills({ skills: { paid: [], other: 'x' } });
  assert.equal(p.length, 1);
  assert.match(p[0], /skills\.other/);
});

test('examples: null and absent keys give no problem', () => {
  assert.deepEqual(validateSkills({ skills: { paid: null, other: null } }), []);
  assert.deepEqual(validateSkills({ skills: {} }), []);
  assert.deepEqual(validateSkills({ skills: { paid: null } }), []);
  assert.deepEqual(validateSkills({ skills: { other: null } }), []);
});
