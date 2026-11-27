// Unit tests for the verdict-only filter interface (scripts/lib/filters.js).
// Validates: Requirements 12.2, 12.6, 12.7, 12.8
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Load a copy of the registry whose filters dir is a temp dir we control.
function withRegistry(files, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'filters-unit-'));
  fs.mkdirSync(path.join(root, 'lib'));
  fs.mkdirSync(path.join(root, 'filters'));
  fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'filters.js'), path.join(root, 'lib', 'filters.js'));
  for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(root, 'filters', name), src);
  const libPath = path.join(root, 'lib', 'filters.js');
  try {
    return fn(require(libPath));
  } finally {
    delete require.cache[libPath];
    for (const f of Object.keys(files)) delete require.cache[path.join(root, 'filters', f)];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const validSrc = `module.exports = { id: 'demo', name: 'Demo', classify: () => ({ verdict: 'clear', evidence: [] }) };`;

test('a filter returning { bucket, signals } is rejected', () => {
  withRegistry({ 'demo.js': validSrc }, ({ toVerdict, get }) => {
    const mod = get('demo');
    assert.throws(() => toVerdict(mod, { bucket: 'clear', signals: [] }), /"demo".*verdict/s);
  });
});

test('a filter declaring buckets is rejected', () => {
  const src = `module.exports = { id: 'old', name: 'Old', buckets: { clear: [] }, classify: () => ({ verdict: 'clear' }) };`;
  withRegistry({ 'old.js': src }, ({ list }) => {
    assert.throws(() => list(), /"old".*buckets.*_template\.js/s);
  });
});

test('an unknown verdict is rejected', () => {
  withRegistry({ 'demo.js': validSrc }, ({ toVerdict, get }) => {
    assert.throws(() => toVerdict(get('demo'), { verdict: 'maybe', evidence: [] }), /"demo"/);
  });
});

test('a valid filter without buckets is accepted', () => {
  withRegistry({ 'demo.js': validSrc }, ({ list, ids, get, toVerdict }) => {
    assert.deepStrictEqual(ids(), ['demo']);
    assert.strictEqual(list().length, 1);
    const mod = get('demo');
    assert.deepStrictEqual(toVerdict(mod, mod.classify({})), { verdict: 'clear', evidence: [] });
    assert.deepStrictEqual(
      toVerdict(mod, { verdict: 'flagged', evidence: [{ quote: 'x' }] }),
      { verdict: 'flagged', evidence: [{ quote: 'x' }] }
    );
  });
});
test('hints are optional, and must be { flagged, unverified } sentences when given', () => {
  const bad = `module.exports = { id: 'demo', name: 'Demo', hints: { maybe: 'x' }, classify: () => ({ verdict: 'clear', evidence: [] }) };`;
  withRegistry({ 'demo.js': bad }, ({ list }) => {
    assert.throws(() => list(), /"demo".*hints/s);
  });
  const good = `module.exports = { id: 'demo', name: 'Demo', hints: { flagged: 'a', unverified: 'b' }, classify: () => ({ verdict: 'clear', evidence: [] }) };`;
  withRegistry({ 'demo.js': good }, ({ get }) => assert.strictEqual(get('demo').hints.flagged, 'a'));
});
test('every shipped filter has a flagged and an unverified hint', () => {
  const Filters = require('../scripts/lib/filters');
  for (const f of Filters.list()) {
    assert.ok(f.hints && typeof f.hints.flagged === 'string' && typeof f.hints.unverified === 'string', `${f.id} needs hints`);
  }
});
test('verdictSummary prints counts and the hints for verdicts that occurred', () => {
  const { verdictSummary } = require('../scripts/lib/screening');
  const f = { id: 'demo', hints: { flagged: 'Check the quote.', unverified: 'Read the posting.' } };
  const jobs = [{ screen: { demo: { verdict: 'flagged' } } }, { screen: { demo: { verdict: 'clear' } } }, { screen: {} }];
  assert.deepStrictEqual(verdictSummary(f, jobs), ['  1 flagged, 0 unverified, 1 clear.', '  Flagged: Check the quote.']);
  assert.deepStrictEqual(verdictSummary({ id: 'demo' }, jobs), ['  1 flagged, 0 unverified, 1 clear.']);
});
