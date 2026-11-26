// Feature: posting-text-screening, Property 11: Every accepted Verdict has a
// well-formed shape. The "stored flagged verdict has evidence" half belongs to
// the Screen_Runner (task 7); this covers what toVerdict guarantees.
// **Validates: Requirements 7.1, 7.2, 9.1, 9.3**
const test = require('node:test');
const assert = require('node:assert');
const { toVerdict } = require('../scripts/lib/filters');

const ITERATIONS = 300;
const VERDICTS = ['clear', 'flagged', 'unverified'];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const str = r => Array.from({ length: Math.floor(r() * 12) }, () => pick(r, 'abcXYZ 019:_-é日')).join('');

function randomEvidence(r) {
  const n = Math.floor(r() * 4);
  return Array.from({ length: n }, () => {
    const item = { quote: str(r), rule: str(r) };
    if (r() < 0.3) item.field = pick(r, ['company', 'location', 'source']);
    return item;
  });
}

// A "garbage" evidence value of a non-array kind.
function nonArray(r) {
  return pick(r, [undefined, null, 0, 1, '', 'x', {}, { length: 2 }, true, () => []]);
}

function randomFilter(r) {
  return { id: 'f' + str(r), name: 'F', classify() {} };
}

test('Property 11: every accepted Verdict has a valid verdict and an array evidence', () => {
  const r = rng(11);
  for (let i = 0; i < ITERATIONS; i++) {
    const f = randomFilter(r);
    const verdict = pick(r, VERDICTS);
    const evidence = r() < 0.7 ? randomEvidence(r) : nonArray(r);
    // Extra stray fields (e.g. old-style signals) must not break acceptance.
    const raw = { verdict, evidence, ...(r() < 0.3 ? { signals: [str(r)], note: str(r) } : {}) };

    const v = toVerdict(f, raw);
    assert.ok(VERDICTS.includes(v.verdict), `verdict ${v.verdict}`);
    assert.strictEqual(v.verdict, verdict);
    assert.ok(Array.isArray(v.evidence), 'evidence is an array');
    if (Array.isArray(evidence)) {
      // Real evidence is passed through untouched, so a flagged verdict that
      // arrived with evidence keeps at least one item (Requirement 7.2).
      assert.deepStrictEqual(v.evidence, evidence);
      if (verdict === 'flagged' && evidence.length > 0) assert.ok(v.evidence.length >= 1);
    } else {
      assert.deepStrictEqual(v.evidence, []);
    }
  }
});

test('Property 11: results without a valid verdict are rejected, naming the filter', () => {
  const r = rng(1111);
  const badVerdicts = [undefined, null, '', 'CLEAR', 'Flagged', 'ok', 'skip', 0, 1, true, {}, [], 'clear ', 'bucket'];
  for (let i = 0; i < ITERATIONS; i++) {
    const f = randomFilter(r);
    const shape = Math.floor(r() * 4);
    let raw;
    if (shape === 0) raw = pick(r, [undefined, null, 0, '', 'clear', false]);
    else if (shape === 1) raw = { bucket: str(r), signals: [str(r)] }; // old interface
    else if (shape === 2) raw = { verdict: pick(r, badVerdicts), evidence: randomEvidence(r) };
    else raw = { evidence: randomEvidence(r) };

    assert.throws(
      () => toVerdict(f, raw),
      err => err instanceof Error && err.message.includes(`"${f.id}"`),
      `should reject ${JSON.stringify(raw)}`
    );
  }
});
