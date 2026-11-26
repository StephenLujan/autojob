// Feature: posting-text-screening, Property 1: Safe_Job_Id is injective and
// reversible, and excludes reserved characters.
// **Validates: Requirements 3.7**
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { safeJobId, unsafeJobId, textPath } = require('../scripts/lib/postingtext');

// Small deterministic PRNG (mulberry32) so failures are reproducible.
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

// Alphabet biased toward characters that stress the escaping scheme.
const POOL = [
  ...'abcXYZ019._-', ':', '/', '\\', '%', 'u', 'A', 'F', '4', '1', ' ', '\0', '\n',
  'é', 'ü', '\u00FF', '\u0100', '日', '本', '😀', '\uD800', '\uDC00', '\uFFFF',
];

function randomId(rand) {
  const len = Math.floor(rand() * 13);
  let s = '';
  for (let i = 0; i < len; i++) {
    s += rand() < 0.85
      ? POOL[Math.floor(rand() * POOL.length)]
      : String.fromCharCode(Math.floor(rand() * 0x10000));
  }
  // Often shaped like a real job id.
  return rand() < 0.4 ? `indeed:${s}` : s;
}

test('Property 1: Safe_Job_Id is reversible, injective, and excludes reserved characters', () => {
  const rand = rng(0xC0FFEE);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prop1-'));
  try {
    const seen = new Map(); // safe id -> original id
    const ids = ['', 'indeed:abc', '%41', 'A', '%u0041', '%', '%25', 'a:b', 'a%3Ab'];
    for (let i = 0; i < 500; i++) ids.push(randomId(rand));

    for (const id of ids) {
      const safe = safeJobId(id);
      // Reversible.
      assert.strictEqual(unsafeJobId(safe), id, `round trip failed for ${JSON.stringify(id)}`);
      // Excludes reserved characters; only the safe set plus '%' escapes appear.
      assert.ok(!/[:/\\]/.test(safe), `reserved char in ${JSON.stringify(safe)}`);
      assert.match(safe, /^[A-Za-z0-9._%-]*$/);
      // Injective: different ids never share a safe id.
      if (seen.has(safe)) {
        assert.strictEqual(seen.get(safe), id,
          `collision: ${JSON.stringify(seen.get(safe))} and ${JSON.stringify(id)} -> ${safe}`);
      } else {
        seen.set(safe, id);
      }
    }

    // File name carries no separators and stays inside the text directory.
    const paths = { jobsDir: tmp };
    for (const id of ids.slice(0, 100)) {
      const p = textPath(paths, id);
      assert.strictEqual(path.dirname(p), path.join(tmp, 'text'));
      assert.ok(!path.basename(p).includes(':'));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
