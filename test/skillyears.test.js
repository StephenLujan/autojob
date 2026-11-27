const test = require('node:test');
const assert = require('node:assert/strict');
const { skillYears } = require('../scripts/lib/skillyears');

const TODAY = new Date(2026, 10, 26); // 2026-11
const job = (start, end) => ({ title: 't', employer: 'e', start, end });

test('the A.4 example: 2019-03 to 2021-06 plus 2021-09 to 2024-07 is 5 years 1 month', () => {
  const r = skillYears([job('2021-09', '2024-07'), job('2019-03', '2021-06')], [0, 1], TODAY);
  assert.deepEqual(r, { years: 5, months: 61, lastUsed: '2024-07',
    text: '2019-03 to 2021-06 plus 2021-09 to 2024-07 = 5 years 1 month, so 5' });
});

test('overlapping jobs count once', () => {
  const r = skillYears([job('2019-01', '2021-01'), job('2018-01', '2020-01')], [0, 1], TODAY);
  assert.equal(r.months, 36);
  assert.equal(r.text, '2018-01 to 2021-01 = 3 years, so 3');
  const inside = skillYears([job('2018-01', '2022-01'), job('2019-01', '2020-01')], [0, 1], TODAY);
  assert.equal(inside.months, 48);
});

test("'present' is this month and wins lastUsed", () => {
  const r = skillYears([job('2025-11', 'present'), job('2010-01', '2012-01')], [1, 0], TODAY);
  assert.equal(r.months, 24 + 12);
  assert.equal(r.lastUsed, 'present');
  assert.match(r.text, /2025-11 to present/);
});

test('year-only dates never overstate: a start counts from December, an end until January', () => {
  const r = skillYears([job('2019', '2021')], [0], TODAY);
  assert.equal(r.months, 13); // 2019-12 to 2021-01
  assert.equal(r.years, 1);
  assert.equal(r.lastUsed, '2021');
  assert.match(r.text, /^2019-12 to 2021-01 = 1 year 1 month, so 1 \(a year-only start counts from December and a year-only end until January/);
  const same = skillYears([job('2020', '2020')], [0], TODAY);
  assert.equal(same.months, 0);
  assert.equal(same.years, 0);
  assert.match(same.text, /^no time = 0 years, so 0/);
});

test('rounds down to whole years', () => {
  assert.equal(skillYears([job('2020-01', '2021-12')], [0], TODAY).years, 1);
  assert.equal(skillYears([job('2020-01', '2020-06')], [0], TODAY).text, '2020-01 to 2020-06 = 0 years 5 months, so 0');
});

test('bad indexes and dates are errors', () => {
  assert.throws(() => skillYears([job('2020-01', '2021-01')], [3], TODAY), /No job at workHistory index 3/);
  assert.throws(() => skillYears([job('2020-13', '2021-01')], [0], TODAY), /not a valid month/);
  assert.throws(() => skillYears([job('present', '2021-01')], [0], TODAY), /start "present"/);
  assert.throws(() => skillYears([], [], TODAY), /at least one job/);
});
