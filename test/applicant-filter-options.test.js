'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateFilterOptions } = require('../scripts/lib/applicant');
const Filters = require('../scripts/lib/filters');

const ITER = 100;
const rint = n => Math.floor(Math.random() * n);
const pick = a => a[rint(a.length)];
const word = () => Array.from({ length: 1 + rint(8) }, () => 'abcdefghijklmnopqrstuvwxyz'[rint(26)]).join('');

const IDS = Filters.ids();
const GIG_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const optKeys = id => Filters.get(id).optionKeys || [];

const validList = () => Array.from({ length: rint(4) }, () => word() + ' ' + word());
const nonObjects = () => [null, [], [1, 2], 'str', 42, 0, true, false, () => {}];
const badLists = () => [undefined, null, 'acme', 7, true, {}, { a: 1 }, [''], ['  '], ['ok', ''], [1], ['ok', null], [['x']]];
const unknownId = () => {
  let s;
  do { s = 'x-' + word(); } while (IDS.includes(s));
  return s;
};
const wellFormedOptions = () => {
  const o = {};
  for (const id of IDS) {
    if (Math.random() < 0.5) continue;
    const blk = {};
    for (const k of optKeys(id)) if (Math.random() < 0.7) blk[k] = validList();
    o[id] = blk;
  }
  return o;
};
const prof = (filterOptions, filters) => {
  const search = {};
  if (filterOptions !== undefined) search.filterOptions = filterOptions;
  if (filters !== undefined) search.filters = filters;
  return { search };
};
const mentions = (problems, ...parts) => problems.some(p => parts.every(s => p.includes(s)));

// Feature: gig-and-spam-filter, Property 15: Validator flags each malformed filterOptions shape and nothing else
test('Property 15: well-formed or absent filterOptions yields no problems', () => {
  for (let i = 0; i < ITER; i++) {
    const filters = Math.random() < 0.5 ? undefined : IDS.filter(() => Math.random() < 0.5);
    assert.deepEqual(validateFilterOptions(prof(wellFormedOptions(), filters)), []);
  }
  assert.deepEqual(validateFilterOptions({}), []);
  assert.deepEqual(validateFilterOptions({ search: {} }), []);
  assert.deepEqual(validateFilterOptions(prof({})), []);
});

// Feature: gig-and-spam-filter, Property 15: non-object filterOptions is flagged
test('Property 15: present non-object filterOptions (arrays, null included) is flagged', () => {
  for (let i = 0; i < ITER; i++) {
    const v = pick(nonObjects());
    const out = validateFilterOptions(prof(v));
    assert.ok(mentions(out, 'search.filterOptions'), `no problem for ${String(v)}`);
  }
});

// Feature: gig-and-spam-filter, Property 15: unknown filter id key is flagged
test('Property 15: unknown key under filterOptions names the key', () => {
  for (let i = 0; i < ITER; i++) {
    const bad = unknownId();
    const o = wellFormedOptions();
    o[bad] = Math.random() < 0.5 ? {} : validList();
    const out = validateFilterOptions(prof(o));
    assert.ok(mentions(out, 'search.filterOptions', `"${bad}"`), out.join('\n'));
    assert.equal(out.length, 1, out.join('\n'));
  }
});

// Feature: gig-and-spam-filter, Property 15: non-object per-filter value is flagged
test('Property 15: non-object per-filter value names the filter id', () => {
  for (let i = 0; i < ITER; i++) {
    const id = pick(IDS);
    const o = wellFormedOptions();
    o[id] = pick(nonObjects());
    const out = validateFilterOptions(prof(o));
    assert.ok(mentions(out, `search.filterOptions.${id}`), out.join('\n'));
    assert.equal(out.length, 1, out.join('\n'));
  }
});

// Feature: gig-and-spam-filter, Property 15: undeclared option keys are flagged
test('Property 15: undeclared key (incl. employment/avoid, any key under clearance) names filter and key', () => {
  const fixed = ['employment', 'avoid', 'filters', 'boards'];
  for (let i = 0; i < ITER; i++) {
    const id = pick(IDS);
    const key = Math.random() < 0.5 ? pick(fixed) : 'k' + word();
    if (optKeys(id).includes(key)) continue;
    const o = wellFormedOptions();
    o[id] = { ...(o[id] && typeof o[id] === 'object' ? o[id] : {}), [key]: Math.random() < 0.5 ? validList() : pick(badLists()) };
    const out = validateFilterOptions(prof(o));
    assert.ok(mentions(out, `search.filterOptions.${id}`, `"${key}"`), out.join('\n'));
  }
  if (IDS.includes('clearance')) {
    for (let i = 0; i < ITER; i++) {
      const key = pick([...fixed, 'allowCompanies', 'denyCompanies', 'k' + word()]);
      const out = validateFilterOptions(prof({ clearance: { [key]: validList() } }));
      assert.ok(mentions(out, 'search.filterOptions.clearance', `"${key}"`), out.join('\n'));
    }
  }
  for (const id of GIG_IDS) {
    for (const key of ['employment', 'avoid']) {
      const out = validateFilterOptions(prof({ [id]: { [key]: ['x'] } }));
      assert.ok(mentions(out, `search.filterOptions.${id}`, `"${key}"`), out.join('\n'));
    }
  }
});

// Feature: gig-and-spam-filter, Property 15: malformed lists under declared keys are flagged
test('Property 15: declared key that is not an array of non-empty strings names filter and option', () => {
  const withKeys = IDS.filter(id => optKeys(id).length);
  assert.ok(withKeys.length > 0);
  for (let i = 0; i < ITER; i++) {
    const id = pick(withKeys);
    const key = pick(optKeys(id));
    const o = wellFormedOptions();
    o[id] = { ...(o[id] && typeof o[id] === 'object' ? o[id] : {}), [key]: pick(badLists()) };
    const out = validateFilterOptions(prof(o));
    assert.ok(mentions(out, `search.filterOptions.${id}.${key}`), out.join('\n'));
    assert.equal(out.length, 1, out.join('\n'));
  }
});

// Feature: gig-and-spam-filter, Property 15: unknown id in search.filters is flagged
test('Property 15: unknown id in search.filters names that id', () => {
  for (let i = 0; i < ITER; i++) {
    const bad = unknownId();
    const filters = IDS.filter(() => Math.random() < 0.5);
    filters.splice(rint(filters.length + 1), 0, bad);
    const out = validateFilterOptions(prof(wellFormedOptions(), filters));
    assert.ok(mentions(out, 'search.filters', `"${bad}"`), out.join('\n'));
    assert.equal(out.length, 1, out.join('\n'));
  }
});

// Feature: gig-and-spam-filter, Property 15: validator never throws
test('Property 15: validator never throws on arbitrary profile shapes', () => {
  const junk = [undefined, null, {}, [], 'x', 5, { search: null }, { search: [] }, { search: { filters: [] } }];
  for (const p of junk) assert.doesNotThrow(() => validateFilterOptions(p));
});

// ---- Unit tests (task 4.4) ----

test('unit: valid filterOptions yields no problems', () => {
  const o = {};
  for (const id of GIG_IDS) o[id] = { allowCompanies: ['Acme'], denyCompanies: ['Bad Co'] };
  assert.deepEqual(validateFilterOptions(prof(o, [...GIG_IDS])), []);
  assert.deepEqual(validateFilterOptions(prof({ 'ai-training-gig': { allowCompanies: [] } })), []);
});

test('unit: non-object filterOptions is flagged', () => {
  for (const v of [null, [], 'x', 5]) {
    const out = validateFilterOptions(prof(v));
    assert.equal(out.length, 1);
    assert.match(out[0], /search\.filterOptions must be an object/);
  }
});

test('unit: unknown filter id under filterOptions is flagged', () => {
  const out = validateFilterOptions(prof({ 'no-such-filter': {} }));
  assert.equal(out.length, 1);
  assert.match(out[0], /unknown filter id "no-such-filter"/);
});

test('unit: non-array list is flagged', () => {
  const out = validateFilterOptions(prof({ 'gig-marketplace': { denyCompanies: 'Acme' } }));
  assert.equal(out.length, 1);
  assert.match(out[0], /search\.filterOptions\.gig-marketplace\.denyCompanies must be an array of non-empty strings/);
});

test('unit: empty-string entry is flagged', () => {
  const out = validateFilterOptions(prof({ 'recruiter-spam': { allowCompanies: ['ok', ''] } }));
  assert.equal(out.length, 1);
  assert.match(out[0], /recruiter-spam\.allowCompanies must be an array of non-empty strings/);
});

test('unit: unknown option key is flagged', () => {
  const out = validateFilterOptions(prof({ 'ai-training-gig': { bogus: ['x'] } }));
  assert.equal(out.length, 1);
  assert.match(out[0], /search\.filterOptions\.ai-training-gig has unknown option "bogus"/);
});

test('unit: employment and avoid keys are rejected for each gig filter', () => {
  for (const id of GIG_IDS) {
    for (const key of ['employment', 'avoid']) {
      const out = validateFilterOptions(prof({ [id]: { [key]: ['x'] } }));
      assert.equal(out.length, 1);
      assert.match(out[0], new RegExp(`search\\.filterOptions\\.${id} has unknown option "${key}"`));
    }
  }
});

test('unit: unknown id in search.filters is flagged', () => {
  const out = validateFilterOptions(prof(undefined, ['recruiter-spam', 'nope']));
  assert.equal(out.length, 1);
  assert.match(out[0], /search\.filters lists unknown filter id "nope"/);
});
