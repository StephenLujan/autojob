'use strict';
// Unit tests for the 2026-11-30 pw.js fixes: phone-field classification, option matching, review text.
const test = require('node:test');
const assert = require('node:assert/strict');
const Answers = require('../scripts/lib/answers');
const AL = require('../scripts/lib/answerlog');

test('bug 1: country code, extension and phone type are not the phone number', () => {
  for (const label of ['Country Phone Code*', 'Phone Extension', 'Phone Device Type*', 'Country Code']) {
    const c = Answers.classifyField({ label, name: '', id: '', control: 'text', type: 'text' });
    assert.notEqual(c.kind, 'phone', label);
  }
  assert.equal(Answers.classifyField({ label: 'Phone Number*', control: 'text', type: 'text' }).kind, 'phone');
  assert.equal(Answers.classifyField({ label: 'Phone', control: 'text', type: 'text' }).kind, 'phone');
});

test('bug 1: samePhone treats different formats of one number as equal', () => {
  assert.equal(Answers.samePhone('(555) 555-0142', '555-555-0142'), true);
  assert.equal(Answers.samePhone('+1 555 555 0142', '555-555-0142'), true);
  assert.equal(Answers.samePhone('(443) 555-0143', '555-555-0142'), false);
  assert.equal(Answers.samePhone('', '555-555-0142'), false);
});

test('bug 3: matchOption prefers the exact option and never picks a substring inside another word', () => {
  const opts = ['Female', 'Male', 'Decline to self-identify'].map(l => ({ label: l, value: l }));
  assert.equal(Answers.matchOption(opts, 'Male'), 'Male');
  assert.equal(Answers.matchOption([{ label: 'Female', value: 'f' }, { label: 'Non-binary', value: 'n' }], 'Male'), null);
  assert.equal(Answers.matchOption([{ label: "Bachelor's Degree", value: 'b' }], 'Bachelor'), "Bachelor's Degree");
  assert.equal(Answers.bestOptionIndex(['Female', 'Male'], ' male '), 1);
  assert.equal(Answers.bestOptionIndex(['Female'], 'Male'), -1);
  assert.equal(Answers.bestOptionIndex(['Yes, I am a protected veteran', 'No'], 'Yes'), 0);
});

test('bug 8: reviewText shows the latest value per field', () => {
  const e = (field, value, extra = {}) => ({ kind: 'answer', action: 'x', field, value, ...extra });
  const entries = [
    e('How Did You Hear About Us?*', 'Indeed'), e('Gender', 'Decline'), e('How Did You Hear About Us?*', '(from clear search)'),
    e('How Did You Hear About Us?*', 'Other'), e('Gender', 'Decline'),
  ];
  const text = AL.reviewText({ title: 'T', company: 'C' }, entries);
  assert.equal((text.match(/How Did You Hear/g) || []).length, 1, text);
  assert.match(text, /How Did You Hear About Us\?\*: Other/);
  assert.equal((text.match(/Gender/g) || []).length, 1, text);
  const full = AL.reviewText({ title: 'T', company: 'C' }, entries, { history: true });
  assert.equal((full.match(/How Did You Hear/g) || []).length, 3, full);
});
