'use strict';
// Feature: skills-split-setup, Property 7
// Language-entry validation names exactly the invalid entries.
// Validates: Requirements 1.11, 5.2, 5.3, 5.4, 5.5, 5.6, 5.8, 9.9
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateLanguages } = require('../scripts/lib/applicant');
const ITER = 200;
const rint = n => Math.floor(Math.random() * n);
const pick = a => a[rint(a.length)];
const rstr = () => 'x' + Array.from({ length: rint(8) }, () => String.fromCharCode(97 + rint(26))).join('');

function wellFormed() {
  return pick([
    () => ({ language: rstr(), type: 'certified', certificate: rstr(), level: rstr() }),
    () => ({ language: rstr(), type: 'self-assessed', level: pick(['basic', 'conversational', 'fluent']) }),
    () => ({ language: rstr(), type: null }),
  ])();
}
function malformed() {
  return pick([
    () => ({ language: pick(['', '  ', undefined, 5]), type: 'self-assessed', level: 'basic' }),
    () => ({ language: rstr(), type: pick(['native', 'Certified', '', 7, 'other']) }),
    () => ({ language: rstr(), type: 'certified', level: rstr() }),
    () => ({ language: rstr(), type: 'certified', certificate: rstr() }),
    () => ({ language: rstr(), type: 'certified', certificate: '', level: rstr() }),
    () => ({ language: rstr(), type: 'self-assessed', level: pick(['expert', '', null, 'Fluent']) }),
    () => ({ language: rstr(), type: 'self-assessed', level: 'fluent', certificate: rstr() }),
  ])();
}
const named = (problems, i) => problems.some(p => p.includes(`languages[${i}]`));

test('Property 7: problems name exactly the malformed indexes', () => {
  for (let n = 0; n < ITER; n++) {
    const flags = Array.from({ length: rint(8) }, () => Math.random() < 0.4);
    const languages = flags.map(bad => (bad ? malformed() : wellFormed()));
    const problems = validateLanguages({ languages });
    flags.forEach((bad, i) => assert.equal(named(problems, i), bad, `index ${i} bad=${bad}: ${JSON.stringify(languages[i])} -> ${problems}`));
    if (!flags.some(Boolean)) assert.deepEqual(problems, []);
  }
});

test('examples', () => {
  const v = languages => validateLanguages({ languages });
  assert.deepEqual(v([{ language: 'Spanish', type: 'certified', certificate: 'DELE B2', level: 'B2' }]), []);
  assert.ok(named(v([{ language: 'Spanish', type: 'certified', level: 'B2' }]), 0));
  assert.deepEqual(v([{ language: 'French', type: 'self-assessed', level: 'basic' }]), []);
  assert.ok(named(v([{ language: 'French', type: 'self-assessed', level: 'expert' }]), 0));
  assert.ok(named(v([{ language: 'French', type: 'self-assessed', level: 'basic', certificate: 'x' }]), 0));
  assert.ok(named(v([{ language: 'French', type: 'native' }]), 0));
  assert.deepEqual(v([{ language: 'French', type: null }]), []);
  assert.deepEqual(v([]), []);
  assert.deepEqual(validateLanguages({ languages: null }), []);
});
