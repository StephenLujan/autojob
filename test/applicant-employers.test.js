'use strict';
// Unit tests for validateEmployers and loadEmployerCatalogue (employer-ats-feeds, Requirements 3, 4.6, 11.8).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('../scripts/lib/applicant');

const profileWith = employers => ({ search: { employers } });
const good = { type: 'greenhouse', slug: 'acme', company: 'Acme' };
const catalogue = [{ name: 'Acme Corp', type: 'lever', slug: 'acme', company: 'Acme Corp', verifiedDate: '2025-01-01' }];
const problemsFor = (e, cat) => A.validateEmployers(profileWith([e]), cat);

test('valid entries and absent employers produce no problems', () => {
  assert.deepEqual(A.validateEmployers(profileWith([good, { ...good, type: 'lever', slug: 'x.y_z-1', location: 'Baltimore, MD', allInMarket: true }])), []);
  assert.deepEqual(A.validateEmployers({ search: {} }), []);
  assert.deepEqual(A.validateEmployers({}), []);
});

test('non-array employers names search.employers', () => {
  const p = A.validateEmployers(profileWith({ type: 'lever' }));
  assert.equal(p.length, 1);
  assert.match(p[0], /search\.employers/);
});

test('non-object entry is reported', () => {
  assert.match(problemsFor('acme')[0], /must be an object/);
  assert.match(problemsFor(null)[0], /must be an object/);
});

test('bad type lists the allowed values', () => {
  const p = problemsFor({ ...good, type: 'workday' });
  assert.equal(p.length, 1);
  for (const t of ['greenhouse', 'lever', 'ashby']) assert.match(p[0], new RegExp(t));
});

test('bad slugs are reported', () => {
  for (const slug of ['../etc', 'a/b', '-lead', '', 'a b', 5, undefined]) {
    const p = problemsFor({ ...good, slug });
    assert.equal(p.length, 1, `slug ${JSON.stringify(slug)}`);
    assert.match(p[0], /slug/);
  }
});

test('missing or empty company is reported', () => {
  for (const company of [undefined, '', '   ', 7]) {
    const p = problemsFor({ ...good, company });
    assert.equal(p.length, 1);
    assert.match(p[0], /company/);
  }
});

test('bad location and allInMarket are reported', () => {
  for (const location of ['', '  ', 5]) assert.match(problemsFor({ ...good, location })[0], /location/);
  for (const allInMarket of ['yes', 1, null]) assert.match(problemsFor({ ...good, allInMarket })[0], /allInMarket/);
});

test('unknown keys are reported', () => {
  const p = problemsFor({ ...good, extra: 1, other: 2 });
  assert.equal(p.length, 1);
  assert.match(p[0], /extra, other/);
});

test('Catalogue_Reference: known ref (case-insensitive) is valid and needs no type/slug/company', () => {
  assert.deepEqual(problemsFor({ ref: 'acme corp' }, catalogue), []);
  assert.deepEqual(problemsFor({ ref: 'Acme Corp', location: 'Towson, MD', allInMarket: false }, catalogue), []);
});

test('Catalogue_Reference: unknown ref lists known names', () => {
  const p = problemsFor({ ref: 'Nope' }, catalogue);
  assert.equal(p.length, 1);
  assert.match(p[0], /not in the employer catalogue/);
  assert.match(p[0], /Acme Corp/);
  assert.match(problemsFor({ ref: 'Nope' }, [])[0], /\(none\)/);
});

test('Catalogue_Reference: override fields are still validated', () => {
  assert.match(problemsFor({ ref: 'Acme Corp', location: '' }, catalogue)[0], /location/);
  assert.match(problemsFor({ ref: 'Acme Corp', allInMarket: 'x' }, catalogue)[0], /allInMarket/);
});

test('validateEmployers never throws on odd input', () => {
  assert.doesNotThrow(() => A.validateEmployers(null));
  assert.doesNotThrow(() => A.validateEmployers(profileWith([{ ref: 'a' }]), 'not-an-array'));
  assert.doesNotThrow(() => A.validateEmployers(profileWith([{ ref: 'a' }]), [null, { name: 3 }]));
});

// ---- loadEmployerCatalogue ----
const tmpFile = (name, content) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogue-'));
  const file = path.join(dir, name);
  if (content !== undefined) fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return { dir, file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
};

test('loader: missing file gives an empty catalogue', () => {
  const t = tmpFile('employer-catalogue.json');
  try { assert.deepEqual(A.loadEmployerCatalogue(t.file), []); } finally { t.cleanup(); }
});

test('loader: default path does not throw', () => {
  assert.ok(Array.isArray(A.loadEmployerCatalogue()));
});

test('loader: loads a catalogue from a temporary path', () => {
  const t = tmpFile('c.json', catalogue);
  try {
    const loaded = A.loadEmployerCatalogue(t.file);
    assert.deepEqual(loaded, catalogue);
    assert.deepEqual(problemsFor({ ref: 'ACME CORP' }, loaded), []);
  } finally { t.cleanup(); }
});

test('loader: invalid JSON names the file', () => {
  const t = tmpFile('c.json', '{ not json');
  try { assert.throws(() => A.loadEmployerCatalogue(t.file), e => e.message.includes(t.file) && /valid JSON/.test(e.message)); } finally { t.cleanup(); }
});

test('loader: non-array names the file', () => {
  const t = tmpFile('c.json', { name: 'x' });
  try { assert.throws(() => A.loadEmployerCatalogue(t.file), e => e.message.includes(t.file) && /array/.test(e.message)); } finally { t.cleanup(); }
});

test('loader: entry missing required fields reports its position and fields', () => {
  for (const field of ['name', 'type', 'slug', 'company']) {
    const entry = { ...catalogue[0] };
    delete entry[field];
    const t = tmpFile('c.json', [catalogue[0], entry]);
    try {
      assert.throws(() => A.loadEmployerCatalogue(t.file), e => e.message.includes('[1]') && e.message.includes(field), field);
    } finally { t.cleanup(); }
  }
  const t = tmpFile('c.json', [null]);
  try { assert.throws(() => A.loadEmployerCatalogue(t.file), /\[0\]/); } finally { t.cleanup(); }
});

test('loader: duplicate names are reported case-insensitively with both positions', () => {
  const t = tmpFile('c.json', [catalogue[0], { ...catalogue[0], name: 'ACME CORP', slug: 'other' }]);
  try { assert.throws(() => A.loadEmployerCatalogue(t.file), e => /duplicates name/.test(e.message) && e.message.includes('[1]') && e.message.includes('[0]')); } finally { t.cleanup(); }
});
