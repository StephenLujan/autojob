// scripts/lib/out.js: compact JSON output and the trimmed scan result.
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../scripts/lib/out');

test('format prints compact JSON on one line', () => {
  const obj = { ok: true, n: 3, list: [1, 2, 3, 4, 5], nested: { a: 'x', b: null }, few: [{ a: 1 }, { a: 2 }] };
  const s = O.format(obj);
  assert.ok(!s.includes('\n'), s);
  assert.deepEqual(JSON.parse(s), obj);
});

test('an array of more than 3 objects prints one element per line, and stays valid JSON', () => {
  const fields = Array.from({ length: 5 }, (_, i) => ({ type: 'text', id: `f${i}`, label: `Field ${i}` }));
  const obj = { ok: true, fields, buttons: ['Next', 'Back'] };
  const s = O.format(obj);
  const lines = s.split('\n');
  assert.equal(lines.length, 7, s); // opening line, 5 elements, closing line
  for (let i = 0; i < 5; i++) assert.deepEqual(JSON.parse(lines[i + 1].replace(/,$/, '')), fields[i]);
  assert.deepEqual(JSON.parse(s), obj);
});

test('format behaves like JSON.stringify for undefined, toJSON and nested arrays', () => {
  const when = new Date('2026-11-26T10:00:00Z');
  const obj = { a: undefined, when, deep: { rows: [{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }] }, mixed: [{ x: 1 }, 2, 3, 4, 5] };
  const s = O.format(obj);
  assert.deepEqual(JSON.parse(s), JSON.parse(JSON.stringify(obj)));
  assert.ok(!s.includes('"a"'));
  assert.ok(!O.format({ mixed: obj.mixed }).includes('\n'), 'a mixed array stays on one line');
  assert.equal(O.format(undefined), 'null');
});

test('out writes format() plus a newline to the given stream', () => {
  let got = '';
  O.out({ ok: true }, { write: s => { got += s; } });
  assert.equal(got, '{"ok":true}\n');
});

test('compactScan drops empty and default keys and caps buttons', () => {
  const r = O.compactScan({
    ok: true, heading: 'Apply',
    fields: [
      { type: 'text', name: '', id: 'fn', label: 'First name', value: '', checked: null, required: false },
      { type: 'checkbox', name: 'agree', id: '', label: 'I agree', value: 'on', checked: false, required: true },
      { type: 'radio', name: 'r', id: 'r1', label: 'Yes', value: 'yes', checked: true, required: false },
      { type: 'password', name: 'pw', id: 'pw', label: 'Password', value: '', masked: true, checked: null, required: false },
    ],
    buttons: Array.from({ length: 20 }, (_, i) => `Button ${i}`),
    errors: [],
  });
  assert.deepEqual(r.fields[0], { type: 'text', id: 'fn', label: 'First name' });
  assert.deepEqual(r.fields[1], { type: 'checkbox', name: 'agree', label: 'I agree', value: 'on', checked: false, required: true });
  assert.deepEqual(r.fields[2], { type: 'radio', name: 'r', id: 'r1', label: 'Yes', value: 'yes', checked: true });
  assert.deepEqual(r.fields[3], { type: 'password', name: 'pw', id: 'pw', label: 'Password', masked: true });
  assert.equal(r.buttons.length, O.MAX_BUTTONS);
  assert.equal(r.moreButtons, 5);
  assert.deepEqual(r.errors, []);
  assert.equal(O.compactScan({ buttons: ['a', 'b'] }).moreButtons, undefined);
});
