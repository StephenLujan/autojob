// scripts/lib/stops.js: stop result shape and exit codes.
const test = require('node:test');
const assert = require('node:assert');
const S = require('../scripts/lib/stops');

test('stop() builds the shared shape', () => {
  assert.deepStrictEqual(S.stop('busy', 'Another script is attached.'),
    { ok: false, stop: 'busy', error: 'Another script is attached.' });
  assert.deepStrictEqual(S.stop('wall', 'Blocked.', { personMustDo: 'Clear the check.', until: '2026-11-26T12:00:00.000Z' }),
    { ok: false, stop: 'wall', error: 'Blocked.', personMustDo: 'Clear the check.', until: '2026-11-26T12:00:00.000Z' });
});

test('exitCodeFor: 3 for a stop, 4 for layout-changed, null otherwise', () => {
  assert.strictEqual(S.STOP_EXIT, 3);
  assert.strictEqual(S.LAYOUT_EXIT, 4);
  assert.strictEqual(S.exitCodeFor(S.stop('upload-outside', 'x')), 3);
  assert.strictEqual(S.exitCodeFor(S.stop('layout-changed', 'x')), 4);
  assert.strictEqual(S.exitCodeFor({ ok: false, error: 'no element' }), null);
  assert.strictEqual(S.exitCodeFor({ ok: true, stop: 'busy' }), null);
  assert.strictEqual(S.exitCodeFor({ ok: true }), null);
  assert.strictEqual(S.exitCodeFor(undefined), null);
});
