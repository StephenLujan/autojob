// lib/profilewriter.js: every path of the template profile can be set, the file still
// loads to the expected object, and its comments stay.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const W = require('../scripts/lib/profilewriter');

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', 'applicants', '_template', 'profile.js'), 'utf8');
const PRIVATE = fs.readFileSync(path.join(__dirname, '..', 'applicants', '_template', 'private.example.js'), 'utf8');
const COMMENTS = src => src.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g) || [];
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** [path keys, value] for every leaf and every object of an object. */
function allPaths(obj, prefix = []) {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = [...prefix, k];
    out.push([p, v]);
    if (isPlainObject(v)) out.push(...allPaths(v, p));
  }
  return out;
}

const OBJECT_LISTS = {
  workHistory: [{ title: 'Shift Leader', employer: "Joe's Diner", location: 'Towson, MD', start: '2020-07', end: 'present' },
    { title: 'Cashier', employer: 'Example Co', start: '2018', end: '2020' }],
  education: [{ school: 'Example High School', credential: 'High School Diploma', year: 2018, notes: '' }],
  'skills.paid': [{ name: 'Customer service', years: 6, lastUsed: '2024' }],
  'skills.other': [{ name: 'Spreadsheets', note: 'Coursework' }],
  languages: [{ language: 'Spanish', type: 'self-assessed', level: 'fluent' }],
  'search.employers': [{ type: 'greenhouse', slug: 'example', company: 'Example Co' }],
};

/** A different value of a fitting type. */
function newValue(keys, v) {
  const dotted = keys.join('.');
  if (OBJECT_LISTS[dotted]) return OBJECT_LISTS[dotted];
  if (Array.isArray(v)) return ['first', 'second'];
  if (isPlainObject(v)) return { addedKey: 'added', 'needs quotes?': 1 };
  if (typeof v === 'string') return `new ${v} with 'quotes' \\ and // slashes`;
  if (typeof v === 'number') return v + 1;
  if (typeof v === 'boolean') return !v;
  return 'was null';
}

function setIn(obj, keys, value) {
  const copy = structuredClone(obj);
  let o = copy;
  for (const k of keys.slice(0, -1)) o = o[k];
  const last = keys[keys.length - 1];
  o[last] = isPlainObject(value) && isPlainObject(o[last]) ? { ...o[last], ...value } : value;
  return copy;
}

test('the template evaluates to the same object require() gives', () => {
  assert.deepEqual(W.evaluate(TEMPLATE), require('../applicants/_template/profile.js'));
});

test('every template path can be set; the file loads to the expected object and keeps its comments', () => {
  const base = W.evaluate(TEMPLATE);
  const comments = COMMENTS(TEMPLATE);
  const paths = allPaths(base);
  assert.ok(paths.length > 70, `only ${paths.length} paths`);
  for (const [keys, v] of paths) {
    const value = newValue(keys, v);
    const out = W.setPath(TEMPLATE, keys, value);
    assert.deepEqual(W.evaluate(out), setIn(base, keys, value), keys.join('.'));
    for (const c of comments) assert.ok(out.includes(c), `${keys.join('.')} lost the comment ${c}`);
  }
});

test('arrays of objects go one per line, indented like the parent, after the kept comment lines', () => {
  const out = W.setPath(TEMPLATE, 'workHistory', OBJECT_LISTS.workHistory);
  assert.match(out, /  workHistory: \[\n    \/\/ Most recent first\. end: 'YYYY-MM' or 'present'\.\n    \/\/ \{ title: 'Shift Leader'.*\n    \{ title: 'Shift Leader', employer: 'Joe\\'s Diner', location: 'Towson, MD', start: '2020-07', end: 'present' \},\n    \{ title: 'Cashier', employer: 'Example Co', start: '2018', end: '2020' \},\n  \],\n/);
  const nested = W.setPath(TEMPLATE, 'skills.paid', OBJECT_LISTS['skills.paid']);
  assert.match(nested, /    paid: \[\n      \/\/ \{ name: 'Customer service', years: 6, lastUsed: '2024' \},\n      \{ name: 'Customer service', years: 6, lastUsed: '2024' \},\n    \],/);
});

test('a value is replaced in place: the trailing comment on its line stays', () => {
  const out = W.setPath(TEMPLATE, 'commute.mode', 'DRIVE');
  assert.match(out, /    mode: 'DRIVE',\s+\/\/ TRANSIT \| DRIVE/);
  assert.equal(out.replace("mode: 'DRIVE'", "mode: 'TRANSIT'"), TEMPLATE.replace(/mode: '[A-Z]+'/, "mode: 'TRANSIT'"));
});

test('missing keys are inserted before the closing brace (multi-line, inline, empty and nested)', () => {
  let out = W.setPath(TEMPLATE, 'middleName', 'Q');
  assert.match(out, /  browser: \{ cdpPort: \d+ \},\n  middleName: 'Q',\n\};/);
  out = W.setPath(out, 'address.unit', '2B');
  assert.match(out, /zip: 'TODO', unit: '2B' \}/);
  out = W.setPath(out, 'answers.other.Have you worked for this company before?', 'No');
  assert.match(out, /    other: \{\n      'Have you worked for this company before\?': 'No',\n    \},/);
  out = W.setPath(out, 'answers.other.Can you lift 50 lb.?', 'Yes');
  out = W.setPath(out, 'policies.extra.deep.key', 3);
  const o = W.evaluate(out);
  assert.equal(o.middleName, 'Q');
  assert.equal(o.address.unit, '2B');
  assert.deepEqual(o.answers.other, { 'Have you worked for this company before?': 'No', 'Can you lift 50 lb.?': 'Yes' });
  assert.deepEqual(o.policies.extra, { deep: { key: 3 } });
  for (const c of COMMENTS(TEMPLATE)) assert.ok(out.includes(c), c);
});

test('a key without a trailing comma gets one before the insert', () => {
  const src = 'module.exports = {\n  a: 1,\n  b: { c: 2 } // note\n};\n';
  const out = W.setPath(src, 'd', [1, 2]);
  assert.equal(out, 'module.exports = {\n  a: 1,\n  b: { c: 2 }, // note\n  d: [1, 2],\n};\n');
});

test('strings, template strings and comments with brackets do not confuse the tokenizer', () => {
  const src = "/* { not this } */\nmodule.exports = {\n  a: 'it\\'s } ]', // }\n  b: `x ${'}'} y`,\n  'c-d': /* , */ [1, { e: '{' }],\n};\n";
  const out = W.setPath(W.setPath(src, 'c-d', []), 'b', 'z');
  assert.deepEqual(W.evaluate(out), { a: "it's } ]", b: 'z', 'c-d': [] });
  assert.ok(out.includes('/* { not this } */') && out.includes('// }'));
  assert.deepEqual(W.getSpan(src, 'a'), { start: src.indexOf("'it"), end: src.indexOf(', // }') });
});

test('private.example.js keys can be set the same way', () => {
  const out = W.setPath(PRIVATE, 'eeoAnswers.gender', 'Decline');
  const o = W.evaluate(out);
  assert.equal(o.eeoAnswers.gender, 'Decline');
  assert.equal(o.eeoAnswers.race, null);
  for (const c of COMMENTS(PRIVATE)) assert.ok(out.includes(c), c);
});

test('a path through a non-object is an error', () => {
  assert.throws(() => W.setPath(TEMPLATE, 'firstName.x', 1), /not an object/);
  assert.throws(() => W.setPath('const x = 1;', 'a', 1), /module\.exports/);
});
