// scripts/lib/pacing.js: env overrides can slow pacing but never go below a board's minimum.
const test = require('node:test');
const assert = require('node:assert');
const { delayRange, jitterMs } = require('../scripts/lib/pacing');

const indeed = { pageDelayMs: [11000, 18000] };

test('no env overrides: the board range', () => {
  assert.deepStrictEqual(delayRange(indeed, {}), [11000, 18000]);
});

test('env below the board minimum is raised to it', () => {
  assert.deepStrictEqual(delayRange(indeed, { PAGE_DELAY_MIN_MS: '2000', PAGE_DELAY_MAX_MS: '3000' }), [11000, 11000]);
  assert.deepStrictEqual(delayRange(indeed, { PAGE_DELAY_MIN_MS: '2000' }), [11000, 18000]);
});

test('env above the board range is kept', () => {
  assert.deepStrictEqual(delayRange(indeed, { PAGE_DELAY_MIN_MS: '20000', PAGE_DELAY_MAX_MS: '30000' }), [20000, 30000]);
  assert.deepStrictEqual(delayRange(indeed, { PAGE_DELAY_MIN_MS: '20000' }), [20000, 20000]);
  assert.deepStrictEqual(delayRange(indeed, { PAGE_DELAY_MAX_MS: '25000' }), [11000, 25000]);
});

test('non-numeric env values are ignored', () => {
  assert.deepStrictEqual(delayRange(indeed, { PAGE_DELAY_MIN_MS: 'fast', PAGE_DELAY_MAX_MS: '' }), [11000, 18000]);
});

test('jitterMs stays inside the range', () => {
  assert.strictEqual(jitterMs(indeed, {}, () => 0), 11000);
  assert.strictEqual(jitterMs(indeed, {}, () => 0.5), 14500);
  assert.ok(jitterMs(indeed, {}, () => 0.999999) < 18000);
  for (let i = 0; i < 200; i++) {
    const ms = jitterMs(indeed, { PAGE_DELAY_MIN_MS: '1' });
    assert.ok(ms >= 11000 && ms < 18000, String(ms));
  }
});
