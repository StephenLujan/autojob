'use strict';
// Fill-plan validation and fingerprint (pure parts of pw.js fillPlan).
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../scripts/lib/fillplan');

test('fingerprint changes with host, path, heading or field keys; stable otherwise', () => {
  const fields = [{ type: 'text', id: 'fn' }, { type: 'email', name: 'email' }];
  const base = F.fingerprint('https://acme.com/apply', 'Apply', fields);
  assert.equal(base, F.fingerprint('https://acme.com/apply?x=1', 'Apply  ', [...fields].reverse())); // order/whitespace/query ignored
  assert.notEqual(base, F.fingerprint('https://other.com/apply', 'Apply', fields));
  assert.notEqual(base, F.fingerprint('https://acme.com/other', 'Apply', fields));
  assert.notEqual(base, F.fingerprint('https://acme.com/apply', 'Step 2', fields));
  assert.notEqual(base, F.fingerprint('https://acme.com/apply', 'Apply', [{ type: 'text', id: 'x' }]));
});

test('validatePlan flags missing host, fingerprint, value and source', () => {
  assert.deepEqual(F.validatePlan({ host: 'acme.com', fingerprint: 'abc', fields: [{ field: { id: 'fn' }, value: 'Jane', source: 'profile' }] }), []);
  const errs = F.validatePlan({ fields: [{ field: {}, source: '' }] });
  assert.ok(errs.some(e => /host/.test(e)));
  assert.ok(errs.some(e => /fingerprint/.test(e)));
  assert.ok(errs.some(e => /field needs an id, name or label/.test(e)));
  assert.ok(errs.some(e => /value is required/.test(e)));
  assert.ok(errs.some(e => /source is required/.test(e)));
  assert.deepEqual(F.validatePlan(null), ['the plan must be a JSON object']);
  assert.deepEqual(F.validatePlan({ host: 'a', fingerprint: 'b', fields: 'x' }).filter(e => /fields/.test(e)).length > 0, true);
});
