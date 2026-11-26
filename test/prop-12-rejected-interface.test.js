// Feature: posting-text-screening, Property 12: Filters outside the verdict interface are rejected
// Validates: Requirements 9.1, 9.2
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { toVerdict } = require('../scripts/lib/filters');

const ITER = 150;
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const ALPHA = 'abcdefghijklmnopqrstuvwxyz';
const randId = () => {
  let s = pick(ALPHA);
  for (let i = 0, n = 2 + rnd(10); i < n; i++) s += pick(ALPHA + '0123456789-');
  return s;
};
const randStr = () => Array.from({ length: rnd(8) }, () => pick(ALPHA + ' _:1')).join('');

// Results that do not carry a valid verdict.
function badResult() {
  const kinds = [
    () => null,
    () => undefined,
    () => 0,
    () => '',
    () => 'flagged',
    () => ({}),
    () => ({ bucket: randStr(), signals: [randStr()] }),
    () => ({ bucket: pick(['clear', 'flagged', 'unverified']), signals: [] }),
    () => ({ verdict: randStr() + '!', evidence: [] }),
    () => ({ verdict: pick(['CLEAR', 'Flagged', 'ok', 'skip', '']), evidence: [] }),
    () => ({ verdict: null }),
    () => ({ verdict: 1 }),
    () => ({ verdict: ['clear'] }),
    () => ({ evidence: [randStr()] }),
  ];
  return pick(kinds)();
}

// Fresh copy of the registry whose filters directory is a temp dir we control.
function makeRegistry(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prop12-'));
  fs.mkdirSync(path.join(root, 'lib'));
  fs.mkdirSync(path.join(root, 'filters'));
  fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'filters.js'), path.join(root, 'lib', 'filters.js'));
  for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(root, 'filters', name), src);
  return { root, registry: require(path.join(root, 'lib', 'filters.js')) };
}

function withRegistry(files, fn) {
  const { root, registry } = makeRegistry(files);
  try {
    fn(registry);
  } finally {
    delete require.cache[path.join(root, 'lib', 'filters.js')];
    for (const f of Object.keys(files)) delete require.cache[path.join(root, 'filters', f)];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('toVerdict rejects results without a valid verdict, naming the filter id', () => {
  for (let i = 0; i < ITER; i++) {
    const id = randId();
    const mod = { id, name: randStr(), classify: () => null };
    assert.throws(
      () => toVerdict(mod, badResult()),
      err => err instanceof Error && err.message.includes(`"${id}"`),
      `iteration ${i}`
    );
  }
});

test('toVerdict still rejects bad results when the module has no id', () => {
  for (let i = 0; i < ITER; i++) {
    assert.throws(() => toVerdict({}, badResult()), err => err instanceof Error && err.message.length > 0);
  }
});

test('registry rejects a filter module that declares buckets, naming the filter id', () => {
  for (let i = 0; i < ITER; i++) {
    const id = randId();
    const buckets = pick([null, {}, [], 0, '', randStr(), { clear: [randStr()] }, ['a', 'b']]);
    const src = `module.exports = { id: ${JSON.stringify(id)}, name: 'n', classify: () => ({ verdict: 'clear', evidence: [] }), buckets: ${JSON.stringify(buckets)} };`;
    withRegistry({ [`${id}.js`]: src }, registry => {
      assert.throws(
        () => registry.list(),
        err => err instanceof Error && err.message.includes(`"${id}"`) && err.message.includes('buckets') && err.message.includes('_template.js'),
        `iteration ${i}`
      );
    });
  }
});

test('registry rejects a filter module missing id, name or classify, naming the filter', () => {
  for (let i = 0; i < ITER; i++) {
    const id = randId();
    const fields = { id: JSON.stringify(id), name: JSON.stringify('n'), classify: '() => ({ verdict: "clear", evidence: [] })' };
    const dropped = [...new Set(Array.from({ length: 1 + rnd(3) }, () => pick(Object.keys(fields))))];
    const kept = Object.keys(fields).filter(k => !dropped.includes(k));
    const src = `module.exports = { ${kept.map(k => `${k}: ${fields[k]}`).join(', ')} };`;
    withRegistry({ [`${id}.js`]: src }, registry => {
      assert.throws(
        () => registry.list(),
        err => err instanceof Error && err.message.includes(id) && dropped.every(k => err.message.includes(k)) && err.message.includes('_template.js'),
        `iteration ${i}: dropped ${dropped}`
      );
    });
  }
});
