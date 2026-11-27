// Unit tests for scripts/lib/gig-data.js (gig-and-spam-filter task 1.3)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const gigData = require('../scripts/lib/gig-data');

const REAL_PATH = gigData.DATA_PATH;
const IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gig-data-test-'));
test.after(() => {
  gigData.DATA_PATH = REAL_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});
test.afterEach(() => { gigData.DATA_PATH = REAL_PATH; });

function section(over = {}) { return { denyCompanies: [], millPhrases: [], ...over }; }
function validData(over = {}) {
  return { 'ai-training-gig': section(), 'gig-marketplace': section(), 'recruiter-spam': section(), ...over };
}
let n = 0;
function fixture(content) {
  const file = path.join(tmp, `fx-${n++}.json`);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}
function useFixture(content) {
  const file = fixture(content);
  gigData.DATA_PATH = file;
  return file;
}
function assertLoadThrows(file, problem) {
  assert.throws(() => gigData.load(), (e) => {
    assert.ok(e.message.includes('gig-companies.json'), `no path in: ${e.message}`);
    assert.ok(problem.test(e.message), `problem ${problem} not in: ${e.message}`);
    return true;
  });
}

test('real data file loads with all three sections and string entries', () => {
  const data = gigData.load();
  for (const id of IDS) {
    assert.ok(data[id], `section ${id}`);
    for (const key of ['denyCompanies', 'millPhrases']) {
      assert.ok(Array.isArray(data[id][key]), `${id}.${key} is array`);
      for (const e of data[id][key]) assert.strictEqual(typeof e, 'string');
    }
  }
});

test('requiring gig-data does not read the data file (bad path only fails on load)', () => {
  gigData.DATA_PATH = path.join(tmp, 'does-not-exist.json');
  assert.strictEqual(typeof gigData.load, 'function');
  assert.throws(() => gigData.load(), /not found/);
});

test('filter modules and Filters.ids() do not read the data file; bad file throws on first classify', () => {
  const dir = path.join(__dirname, '..', 'scripts', 'filters');
  const present = IDS.filter(id => fs.existsSync(path.join(dir, `${id}.js`)));
  if (!present.length) return; // filter modules not written yet
  // Run in a fresh process-like state: bad file configured before any filter is loaded.
  gigData.DATA_PATH = useFixture('{ not json');
  const Filters = require('../scripts/lib/filters');
  assert.doesNotThrow(() => {
    for (const id of present) require(path.join(dir, id));
    Filters.ids();
  });
  for (const id of present) {
    const mod = require(path.join(dir, id));
    assert.throws(() => mod.classify({
      job: { jobId: 'indeed:x', title: 'T', company: 'Acme' },
      scannedText: 'hello', cardOnly: false, truncated: false, options: {},
    }), /invalid JSON/);
  }
});

test('missing file throws with path and problem', () => {
  gigData.DATA_PATH = path.join(tmp, 'nope.json');
  assertLoadThrows(null, /file not found at .*nope\.json/);
});

test('invalid JSON throws with path and problem', () => {
  useFixture('{ "ai-training-gig": ');
  assertLoadThrows(null, /invalid JSON/);
});

test('missing section throws naming the filter', () => {
  const d = validData();
  delete d['gig-marketplace'];
  useFixture(d);
  assertLoadThrows(null, /missing section for filter "gig-marketplace"/);
});

test('missing list throws naming the list and filter', () => {
  const d = validData({ 'recruiter-spam': { denyCompanies: [] } });
  useFixture(d);
  assertLoadThrows(null, /missing list "millPhrases" for filter "recruiter-spam"/);
});

test('non-string entry throws naming the list and filter', () => {
  useFixture(validData({ 'ai-training-gig': section({ denyCompanies: ['Ok', 5] }) }));
  assertLoadThrows(null, /non-string entry in "denyCompanies" for filter "ai-training-gig"/);
});

test('bad regex in millPhrases throws naming the entry and filter', () => {
  useFixture(validData({ 'gig-marketplace': section({ millPhrases: ['fine', 'bad(group'] }) }));
  assertLoadThrows(null, /Invalid millPhrases entry "bad\(group" for filter "gig-marketplace"/);
});

test('allowCompanies overrides the data-file denylist', () => {
  useFixture(validData({ 'ai-training-gig': section({ denyCompanies: ['Acme Inc'] }) }));
  const job = { company: 'ACME, LLC' };
  assert.strictEqual(gigData.isDenylisted('ai-training-gig', job, {}), true);
  assert.strictEqual(gigData.isDenylisted('ai-training-gig', job, { allowCompanies: ['acme'] }), false);
});

test('denyCompanies option adds to the data-file denylist', () => {
  useFixture(validData({ 'ai-training-gig': section({ denyCompanies: ['Acme'] }) }));
  assert.strictEqual(gigData.isDenylisted('ai-training-gig', { company: 'Zed Corp' }, {}), false);
  assert.strictEqual(gigData.isDenylisted('ai-training-gig', { company: 'Zed Corp' }, { denyCompanies: ['Zed'] }), true);
  assert.strictEqual(gigData.isDenylisted('ai-training-gig', { company: 'Acme' }, { denyCompanies: ['Zed'] }), true);
});

test('allow wins when a company is on both the allow and deny lists', () => {
  useFixture(validData());
  const opts = { allowCompanies: ['Zed'], denyCompanies: ['Zed'] };
  assert.strictEqual(gigData.isDenylisted('recruiter-spam', { company: 'Zed' }, opts), false);
});

test('empty options, undefined options and empty company are handled', () => {
  useFixture(validData({ 'recruiter-spam': section({ denyCompanies: ['Acme'] }) }));
  assert.strictEqual(gigData.isDenylisted('recruiter-spam', { company: 'Acme' }, {}), true);
  assert.strictEqual(gigData.isDenylisted('recruiter-spam', { company: 'Acme' }, undefined), true);
  assert.strictEqual(gigData.isDenylisted('recruiter-spam', { company: '' }, { denyCompanies: [''] }), false);
  assert.strictEqual(gigData.isDenylisted('recruiter-spam', {}, {}), false);
});

test('escaped-hyphen quote keeps the backslash', () => {
  useFixture(validData({ 'ai-training-gig': section({ millPhrases: ['pay per task'] }) }));
  const text = 'Earn: pay\\-per\\-task work';
  const m = gigData.matchMillPhrase('ai-training-gig', text);
  assert.ok(m);
  assert.strictEqual(m[0], 'pay\\-per\\-task');
  assert.ok(text.includes(m[0]));
});

// ---------------------------------------------------------------------------
// Feature: gig-and-spam-filter, Property 14: The shared data file loads successfully and only with valid, string-only content
// Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6
// ---------------------------------------------------------------------------
const { execFileSync } = require('child_process');

let seed = 0x14c0ffee;
function rnd() { // mulberry32, deterministic
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (k) => Math.floor(rnd() * k);
const pick = (arr) => arr[ri(arr.length)];
const WORDS = ['acme', 'zed', 'labs', 'data', 'pay', 'task', 'remote', 'gig', 'train', 'ai', 'quick', 'earn'];
const word = () => pick(WORDS) + (rnd() < 0.3 ? String(ri(100)) : '');
const phrase = () => Array.from({ length: 1 + ri(4) }, word).join(' ');
const GOOD_REGEX = [() => phrase(), () => `${word()}s?`, () => `(${word()}|${word()}) ${word()}`, () => `${word()}\\s*/\\s*${word()}`, () => `${word()}[:\\s]`];
const BAD_REGEX = ['bad(group', '[unclosed', '*lead', 'x{2,1}', '(?<n', '\\'];
const list = (gen) => Array.from({ length: ri(6) }, gen);
function randomValid() {
  const d = {};
  for (const id of IDS) d[id] = { denyCompanies: list(phrase), millPhrases: list(() => pick(GOOD_REGEX)()) };
  return d;
}
const NON_STRINGS = [5, null, true, {}, ['x'], 1.5];
// Each mutator returns { data | raw, expect: RegExp } describing the malformed variant.
const MUTATORS = [
  (d, id) => { delete d[id]; return { data: d, expect: new RegExp(`missing section for filter "${id}"`) }; },
  (d, id) => { d[id] = pick([null, 'str', 7, []]); return { data: d, expect: new RegExp(`missing section for filter "${id}"`) }; },
  (d, id) => { const k = pick(['denyCompanies', 'millPhrases']); delete d[id][k]; return { data: d, expect: new RegExp(`missing list "${k}" for filter "${id}"`) }; },
  (d, id) => { const k = pick(['denyCompanies', 'millPhrases']); d[id][k] = 'not-an-array'; return { data: d, expect: new RegExp(`missing list "${k}" for filter "${id}"`) }; },
  (d, id) => {
    const k = pick(['denyCompanies', 'millPhrases']);
    d[id][k].splice(ri(d[id][k].length + 1), 0, pick(NON_STRINGS));
    return { data: d, expect: new RegExp(`non-string entry in "${k}" for filter "${id}"`) };
  },
  (d, id) => {
    const bad = pick(BAD_REGEX);
    d[id].millPhrases.splice(ri(d[id].millPhrases.length + 1), 0, bad);
    const esc = bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { data: d, expect: new RegExp(`Invalid millPhrases entry "${esc}" for filter "${id}"`) };
  },
  (d) => ({ raw: JSON.stringify(d).slice(0, 5 + ri(20)) + '{', expect: /invalid JSON/ }),
  () => ({ raw: pick(['', '   ', '{', 'nope']), expect: /invalid JSON/ }),
  () => ({ raw: pick(['[]', 'null', '42']), expect: /top level must be an object|invalid JSON/ }),
];
function randomMalformed(i) {
  const d = randomValid();
  const id = pick(IDS);
  if (i % (MUTATORS.length + 1) === MUTATORS.length) return { missingFile: true, expect: /file not found at .*gig-companies\.json|file not found at .*missing-/ };
  return MUTATORS[i % (MUTATORS.length + 1)](d, id);
}

test('Property 14: well-formed data files load, every entry a string (>=100 iterations)', () => {
  for (let i = 0; i < 150; i++) {
    const d = randomValid();
    useFixture(d);
    const loaded = gigData.load();
    for (const id of IDS) {
      assert.deepStrictEqual(loaded[id].denyCompanies, d[id].denyCompanies, `iter ${i}`);
      assert.deepStrictEqual(loaded[id].millPhrases, d[id].millPhrases, `iter ${i}`);
      for (const k of ['denyCompanies', 'millPhrases']) {
        for (const e of loaded[id][k]) assert.strictEqual(typeof e, 'string');
      }
    }
  }
});

test('Property 14: malformed data files throw naming the path, filter id and entry (>=100 iterations)', () => {
  for (let i = 0; i < 200; i++) {
    const v = randomMalformed(i);
    gigData.DATA_PATH = v.missingFile ? path.join(tmp, `missing-${i}.json`) : fixture(v.raw !== undefined ? v.raw : v.data);
    assert.throws(() => gigData.load(), (e) => {
      assert.ok(e.message.includes('gig-companies.json'), `iter ${i}: no data file name in: ${e.message}`);
      assert.ok(v.expect.test(e.message), `iter ${i}: ${v.expect} not in: ${e.message}`);
      return true;
    }, `iter ${i}`);
  }
});

test('Property 14: requiring Gig_Filter modules and Filters.ids() never read a malformed file; error only on first classify (>=100 iterations)', () => {
  const files = [];
  for (let i = 0; i < 120; i++) {
    const v = randomMalformed(i);
    files.push(v.missingFile ? path.join(tmp, `lazy-missing-${i}.json`) : fixture(v.raw !== undefined ? v.raw : v.data));
  }
  const listFile = fixture(files);
  const script = `
    const fs = require('fs');
    const files = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
    const gigData = require(${JSON.stringify(path.resolve(__dirname, '..', 'scripts', 'lib', 'gig-data'))});
    const bad = new Set(files);
    let reads = 0;
    const orig = fs.readFileSync;
    fs.readFileSync = function (p, ...rest) { if (bad.has(String(p))) reads++; return orig.call(this, p, ...rest); };
    const out = { requireReads: 0, idsReads: 0, results: [] };
    gigData.DATA_PATH = files[0];
    const Filters = require(${JSON.stringify(path.resolve(__dirname, '..', 'scripts', 'lib', 'filters'))});
    const mods = ${JSON.stringify(IDS)}.map(id => require(${JSON.stringify(path.resolve(__dirname, '..', 'scripts', 'filters'))} + '/' + id));
    out.requireReads = reads;
    for (const f of files) {
      gigData.DATA_PATH = f;
      const before = reads;
      const ids = Filters.ids();
      const idsOk = Array.isArray(ids) && ${JSON.stringify(IDS)}.every(i => ids.includes(i));
      out.idsReads += reads - before;
      const errs = mods.map(m => {
        try { m.classify({ job: { jobId: 'indeed:x', title: 'T', company: 'Acme' }, scannedText: 'hello', cardOnly: false, truncated: false, options: {} }); return null; }
        catch (e) { return e.message; }
      });
      out.results.push({ f, idsOk, errs });
    }
    process.stdout.write(JSON.stringify(out));
  `;
  const stdout = execFileSync(process.execPath, ['-e', script, listFile], { encoding: 'utf8', timeout: 60000 });
  const out = JSON.parse(stdout);
  assert.strictEqual(out.requireReads, 0, 'requiring filter modules read the data file');
  assert.strictEqual(out.idsReads, 0, 'Filters.ids() read the data file');
  assert.strictEqual(out.results.length, files.length);
  for (const r of out.results) {
    assert.ok(r.idsOk, 'Filters.ids() lists the gig filters');
    for (const msg of r.errs) {
      assert.ok(msg && msg.includes('gig-companies.json'), `classify did not throw naming the data file for ${r.f}: ${msg}`);
    }
  }
});

// Feature: gig-and-spam-filter, Property 10: Company name comparison is normalization-stable
// Validates: Requirements 9.4
test('property 10: company comparison is stable under case/whitespace/punctuation/suffix decoration', () => {
  const WORDS = ['acme', 'globex', 'initech', 'umbrella', 'stark', 'wayne', 'hooli', 'soylent', 'tyrell', 'cyberdyne', 'data', 'labs', 'ai', 'works'];
  const SUFFIXES = ['', ' Inc', ' Inc.', ' LLC', ' LLC.', ' Ltd', ' Ltd.', ' Corp', ' Corp.', ', Inc.', ', LLC'];
  const PUNCT = ['', '', '.', ',', '!', "'", '"', '(', ')', '&', '-'];
  const rnd = (n) => Math.floor(Math.random() * n);
  const pick = (a) => a[rnd(a.length)];
  const randomCase = (s) => [...s].map((c) => (Math.random() < 0.5 ? c.toUpperCase() : c.toLowerCase())).join('');
  const randomBase = () => Array.from({ length: 1 + rnd(3) }, () => pick(WORDS)).join(' ');
  // Punctuation is stripped without inserting spaces, so it goes at word edges and inside words, never replacing the space.
  function decorate(base) {
    const body = base.split(' ').map((w) => pick(PUNCT) + randomCase(w) + pick(PUNCT)).join(' ');
    const sfx = pick(SUFFIXES);
    const pad = () => ' '.repeat(rnd(3)) + (Math.random() < 0.2 ? '\t' : '');
    return pad() + body + (sfx.startsWith(',') || Math.random() < 0.5 ? sfx : ' '.repeat(1 + rnd(2)) + sfx.trim()) + pad();
  }
  let equalSeen = 0, differSeen = 0;
  for (let i = 0; i < 300; i++) {
    const a = randomBase();
    const b = Math.random() < 0.5 ? a : randomBase();
    const job = decorate(a);
    const entry = decorate(b);
    const expected = a === b;
    assert.strictEqual(gigData.sameCompany(job, entry), expected,
      `job=${JSON.stringify(job)} entry=${JSON.stringify(entry)} expected=${expected}`);
    expected ? equalSeen++ : differSeen++;
  }
  assert.ok(equalSeen > 20 && differSeen > 20, 'generator should exercise both outcomes');
});

// Feature: gig-and-spam-filter, Property 11: Per-applicant overrides combine with the data file by set union/difference, with allow winning ties
// Validates: Requirements 9.1, 9.2, 9.3, 9.5
test('property 11: denylisted iff in data-file denylist or denyCompanies, and not in allowCompanies', () => {
  const POOL = ['acme', 'globex', 'initech', 'umbrella', 'stark', 'wayne', 'hooli', 'soylent', 'tyrell', 'cyberdyne'];
  const SFX = ['', ' Inc', ' LLC.', ', Inc.', ' Corp'];
  const rnd = (n) => Math.floor(Math.random() * n);
  const subset = () => POOL.filter(() => Math.random() < 0.3);
  const decorate = (b) => {
    const s = Math.random() < 0.5 ? b.toUpperCase() : b[0].toUpperCase() + b.slice(1);
    return s + SFX[rnd(SFX.length)];
  };
  let denied = 0, notDenied = 0, bothSeen = 0, noOptsSeen = 0;
  for (let i = 0; i < 200; i++) {
    const fileDeny = subset();
    const optDeny = subset();
    const optAllow = subset();
    const id = IDS[rnd(IDS.length)];
    useFixture(validData({ [id]: section({ denyCompanies: fileDeny.map(decorate) }) }));
    // Variants of options: full, absent, empty object, only one list.
    const variant = i % 4;
    let options, d = optDeny, a = optAllow;
    if (variant === 0) options = { denyCompanies: optDeny.map(decorate), allowCompanies: optAllow.map(decorate) };
    else if (variant === 1) { options = i % 8 === 1 ? undefined : {}; d = []; a = []; noOptsSeen++; }
    else if (variant === 2) { options = { denyCompanies: optDeny.map(decorate) }; a = []; }
    else { options = { allowCompanies: optAllow.map(decorate) }; d = []; }
    for (const base of POOL) {
      const expected = (fileDeny.includes(base) || d.includes(base)) && !a.includes(base);
      if (d.includes(base) && a.includes(base)) bothSeen++;
      const actual = gigData.isDenylisted(id, { company: decorate(base) }, options);
      assert.strictEqual(actual, expected,
        `iter ${i} id=${id} base=${base} fileDeny=${fileDeny} deny=${d} allow=${a} options=${JSON.stringify(options)}`);
      expected ? denied++ : notDenied++;
    }
  }
  assert.ok(denied > 50 && notDenied > 50, 'generator should exercise both outcomes');
  assert.ok(bothSeen > 0, 'generator should hit employers in both allow and deny');
  assert.ok(noOptsSeen > 0);
});
