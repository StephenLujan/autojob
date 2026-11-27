'use strict';
// Validates: Requirements 1.11, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.10, 5.7, 5.8, 9.7
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../scripts/lib/applicant');
const { gaps } = A;

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rint = (n) => Math.floor(Math.random() * n);

// Field values: null, TODO string, ordinary string, number, absent (undefined key omitted).
const VALUES = [null, 'TODO', 'fill TODO here', 'Python', 5, undefined, 'todo', 'TODOS'];
const hasTodo = (v) => typeof v === 'string' && /\bTODO\b/.test(v);

function genEntry(fields) {
  const e = {};
  for (const f of fields) {
    const v = pick(VALUES);
    if (v !== undefined) e[f] = v;
  }
  return e;
}
const genArr = (fields) => Array.from({ length: rint(4) }, () => genEntry(fields));

// Feature: skills-split-setup, Property 5
test('Property 5: gaps finds every null/TODO in skills and languages by position, nowhere else', () => {
  for (let n = 0; n < 200; n++) {
    const paid = genArr(['name', 'years', 'lastUsed']);
    const other = genArr(['name', 'years', 'lastUsed', 'note']);
    const languages = genArr(['name', 'type', 'certificate']);
    const profile = {
      skills: { paid, other },
      languages,
      workHistory: [genEntry(['title', 'end'])],
      education: [genEntry(['school'])],
      search: { employers: [genEntry(['slug', 'name'])] },
      answers: { workAuthStatus: pick([null, 'TODO', 'citizen']) },
    };
    const expUnknown = [];
    const expTodo = [];
    const walk = (key, arr, optional) => arr.forEach((e, i) => {
      for (const [f, v] of Object.entries(e)) {
        const p = `${key}[${i}].${f}`;
        if (v === null && f !== optional) expUnknown.push(p);
        else if (hasTodo(v)) expTodo.push(p);
      }
    });
    walk('skills.paid', paid, null);
    walk('skills.other', other, 'note');
    walk('languages', languages, 'certificate');
    const wa = profile.answers.workAuthStatus;
    if (wa === null) expUnknown.push('answers.workAuthStatus');
    else if (hasTodo(wa)) expTodo.push('answers.workAuthStatus');

    const g = gaps(profile);
    assert.deepEqual([...g.unknown].sort(), expUnknown.sort());
    assert.deepEqual([...g.todo].sort(), expTodo.sort());
  }
});

test('gaps is exported as a function', () => {
  assert.equal(typeof A.gaps, 'function');
});

test('null years and null lastUsed are reported by position', () => {
  const g = gaps({ skills: { paid: [{ name: 'a', years: null, lastUsed: '2020' }, { name: 'b', years: 1, lastUsed: null }], other: [] } });
  assert.deepEqual(g.unknown, ['skills.paid[0].years', 'skills.paid[1].lastUsed']);
  assert.deepEqual(g.todo, []);
});

test('null skills, skills.paid, skills.other, languages each reported once', () => {
  assert.deepEqual(gaps({ skills: null }).unknown, ['skills']);
  assert.deepEqual(gaps({ skills: { paid: null, other: [] } }).unknown, ['skills.paid']);
  assert.deepEqual(gaps({ skills: { paid: [], other: null } }).unknown, ['skills.other']);
  assert.deepEqual(gaps({ languages: null }).unknown, ['languages']);
});

test('absent note and null note are not gaps', () => {
  const g = gaps({ skills: { paid: [], other: [{ name: 'a', years: 1, lastUsed: 'present' }, { name: 'b', years: 1, lastUsed: 'present', note: null }] } });
  assert.deepEqual(g, { todo: [], unknown: [] });
});

test('null certificate on a self-assessed language is not a gap; null type is', () => {
  const g = gaps({ languages: [{ name: 'Spanish', type: 'self-assessed', certificate: null }, { name: 'French', type: null }] });
  assert.deepEqual(g.unknown, ['languages[1].type']);
});

test('empty arrays produce no gap', () => {
  assert.deepEqual(gaps({ skills: { paid: [], other: [] }, languages: [] }), { todo: [], unknown: [] });
});

test('TODO string inside an entry goes to todo', () => {
  const g = gaps({ skills: { paid: [{ name: 'TODO', years: 1, lastUsed: '2020' }], other: [] } });
  assert.deepEqual(g.todo, ['skills.paid[0].name']);
  assert.deepEqual(g.unknown, []);
});

test('null answers.workAuthStatus is reported', () => {
  assert.deepEqual(gaps({ answers: { workAuthStatus: null } }).unknown, ['answers.workAuthStatus']);
});

test('arrays outside skills/languages are never descended into', () => {
  const g = gaps({
    workHistory: [{ title: null, end: 'TODO' }],
    education: [{ school: null, degree: 'TODO' }],
    search: { employers: [{ slug: null, name: 'TODO' }] },
  });
  assert.deepEqual(g, { todo: [], unknown: [] });
});
