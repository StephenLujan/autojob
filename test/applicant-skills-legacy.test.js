// Feature: skills-split-setup, Property 4
// Validates: Requirements 1.10, 1.11, 2.1, 2.2, 2.3, 2.4, 9.6
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSkills } = require('../scripts/lib/applicant');

const ITERATIONS = 150;
const int = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[int(a.length)];
const clone = (v) => JSON.parse(JSON.stringify(v));

const isLegacy = (m) => /Legacy skills shape/.test(m);
const isNonObject = (m) => /^skills must be an object/.test(m);

function randomScalar() {
  return pick([() => int(1000) - 500, () => Math.random() * 100, () => 'str' + int(100), () => '', () => true, () => false])();
}
function randomArray() {
  return Array.from({ length: int(5) }, () => pick([randomScalar, () => ({ name: 'x' + int(9) }), () => null])());
}
function newShape() {
  return {
    paid: Array.from({ length: int(3) }, (_, i) => ({ name: 'S' + i, years: int(20), lastUsed: pick([null, 'present', '2020', '2021-05']) })),
    other: Array.from({ length: int(3) }, (_, i) => ({ name: 'O' + i, note: pick([null, 'ok']) })),
  };
}

test('Property 4: legacy, non-object and null skills are disjoint outcomes', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const base = { name: 'n' + int(100) };
    const kind = int(4);
    let profile, expectLegacy = false, expectNonObject = false;
    if (kind === 0) { profile = { ...base, skills: randomArray() }; expectLegacy = true; }
    else if (kind === 1) { profile = { ...base, skills: pick([() => int(1000) - 500, () => Math.random() * 50, () => 'abc' + int(50), () => '', () => true, () => false])() }; expectNonObject = true; }
    else if (kind === 2) { profile = { ...base, skills: null }; }
    else { profile = { ...base, skills: newShape() }; }
    if (int(2) === 0 && kind === 3) { profile.experienceYears = int(20); expectLegacy = true; }
    const before = clone(profile);
    const problems = validateSkills(profile);
    assert.deepEqual(profile, before, 'profile must not be mutated');
    const legacy = problems.filter(isLegacy);
    const nonObj = problems.filter(isNonObject);
    assert.equal(legacy.length, expectLegacy ? 1 : 0, JSON.stringify(profile));
    assert.equal(nonObj.length, expectNonObject ? 1 : 0, JSON.stringify(profile));
    if (kind === 2) assert.deepEqual(problems, []);
    if (kind === 3 && !expectLegacy) assert.deepEqual(problems, []);
    assert.ok(!(legacy.length && nonObj.length));
  }
});

test('flat skills array gives exactly one legacy problem and no non-object problem', () => {
  const problems = validateSkills({ skills: ['JavaScript', 'SQL'] });
  assert.equal(problems.length, 1);
  assert.ok(isLegacy(problems[0]));
  assert.equal(problems.filter(isNonObject).length, 0);
});

test('skills as number or string gives exactly one non-object problem naming skills', () => {
  for (const skills of [5, 'JavaScript']) {
    const problems = validateSkills({ skills });
    assert.equal(problems.length, 1);
    assert.ok(isNonObject(problems[0]));
    assert.match(problems[0], /skills/);
    assert.equal(problems.filter(isLegacy).length, 0);
  }
});

test('skills: null gives no problem', () => {
  assert.deepEqual(validateSkills({ skills: null }), []);
});

test('experienceYears alone, including {}, gives the legacy problem', () => {
  for (const experienceYears of [{}, { js: 3 }, 7]) {
    const problems = validateSkills({ experienceYears });
    assert.equal(problems.length, 1);
    assert.ok(isLegacy(problems[0]));
  }
});

test('new shape gives neither legacy nor non-object problem', () => {
  const problems = validateSkills({ skills: { paid: [{ name: 'JS', years: 3, lastUsed: 'present' }], other: [{ name: 'Go' }] } });
  assert.equal(problems.filter(isLegacy).length, 0);
  assert.equal(problems.filter(isNonObject).length, 0);
});

test('legacy message mentions experienceYears and resume.md', () => {
  const [msg] = validateSkills({ skills: ['a'] });
  assert.match(msg, /experienceYears/);
  assert.match(msg, /resume\.md/);
});

test('validateSkills does not mutate the profile', () => {
  const profiles = [
    { skills: ['a', 'b'], experienceYears: { a: 1 } },
    { skills: 3 },
    { skills: null },
    { skills: newShape() },
    { experienceYears: {} },
  ];
  for (const p of profiles) {
    const before = clone(p);
    validateSkills(p);
    assert.deepEqual(p, before);
  }
});
