'use strict';
// Property tests for employer configuration, catalogue loading, validateCommute and `applicant.js show`
// (employer-ats-feeds Properties 15, 16, 17, 20, 29). Hand-rolled randomized loops, no new dependency.
//
// Property 15 note: duplicate type+slug reporting belongs to runFeeds (task 6.2), not validateEmployers
// (see tasks.md 3.1), so that sub-assertion is skipped here and must be covered by prop-feeds-run.
// Property 17 note: show() is not exported (scripts/applicant.js runs its CLI on require), so it is
// driven in-process by requiring the script fresh with argv `show <id>` and capturing stdout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('../scripts/lib/applicant');
const Boards = require('../scripts/lib/boards');

const ITER = 120;
let seed = 0x5eed1234;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const int = n => Math.floor(rnd() * n);
const pick = arr => arr[int(arr.length)];
const WORDS = ['acme', 'Globex', 'init.ech', 'a-b_c', 'X1', 'Umbrella', 'wayne'];
const slug = () => pick(WORDS) + int(1000);
const junk = () => pick([null, undefined, 0, 7, '', 'x', true, false, [], [1, 'a'], {}, { a: 1 }, () => 1, NaN]);
const tmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const catalogueNames = ['Acme Corp', 'Globex', 'Initech'];
const catalogue = catalogueNames.map(name => ({ name, type: 'lever', slug: name.toLowerCase().replace(/\W/g, ''), company: name }));

function goodEntry() {
  if (rnd() < 0.25) {
    const e = { ref: pick(catalogueNames) };
    if (rnd() < 0.5) e.location = 'Baltimore, MD';
    if (rnd() < 0.5) e.allInMarket = rnd() < 0.5;
    return e;
  }
  const e = { type: pick(A.EMPLOYER_TYPES), slug: slug(), company: 'Co ' + int(100) };
  if (rnd() < 0.5) e.location = 'City ' + int(50);
  if (rnd() < 0.5) e.allInMarket = rnd() < 0.5;
  return e;
}
// Each defect turns a well-formed non-ref entry into one that violates exactly one rule.
const DEFECTS = [
  e => ({ ...e, type: pick(['workday', '', 5, null, 'Greenhouse ']) }),
  e => ({ ...e, slug: pick(['../etc', 'a/b', '-lead', '', 'a b', 5, null]) }),
  e => ({ ...e, company: pick(['', '   ', 5, null]) }),
  e => ({ ...e, location: pick(['', '  ', 5, {}, []]) }),
  e => ({ ...e, allInMarket: pick(['yes', 1, 0, null, {}]) }),
  e => ({ ...e, unexpectedKey: 1 }),
  e => ({ ref: 'No Such Employer ' + int(1000) }),
];
const plainEntry = () => { let e; do e = goodEntry(); while (e.ref); return e; };

test('Property 15: validateEmployers reports exactly the defined problems and never throws', () => {
  // Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9
  for (let it = 0; it < ITER; it++) {
    // Well-formed lists produce no problems. Slugs are unique, so no duplicate type+slug pair exists
    // (duplicate pairs are reported by runFeeds, not here).
    const n = 1 + int(5);
    const list = Array.from({ length: n }, goodEntry);
    assert.deepEqual(A.validateEmployers({ search: { employers: list } }, catalogue), []);

    // One injected defect gives exactly one problem, naming the entry's index.
    const i = int(n);
    const defect = pick(DEFECTS);
    const bad = list.slice();
    bad[i] = defect(plainEntry());
    const p = A.validateEmployers({ search: { employers: bad } }, catalogue);
    assert.equal(p.length, 1, JSON.stringify({ bad: bad[i], p }));
    assert.ok(p[0].includes(`search.employers[${i}]`), p[0]);

    // Non-array employers: one problem naming search.employers.
    const notArray = pick([null, 0, 5, 'x', true, {}, { type: 'lever' }]);
    const q = A.validateEmployers({ search: { employers: notArray } }, catalogue);
    assert.equal(q.length, 1);
    assert.match(q[0], /search\.employers/);

    // Non-object entries are reported by index.
    const k = int(n);
    const withJunk = list.slice();
    withJunk[k] = pick([null, 'acme', 5, true, [], [1]]);
    const r = A.validateEmployers({ search: { employers: withJunk } }, catalogue);
    assert.equal(r.length, 1);
    assert.match(r[0], new RegExp(`search\\.employers\\[${k}\\].*object`));

    // Never throws for arbitrary profile / catalogue values.
    const arbitraryProfile = pick([junk(), { search: junk() }, { search: { employers: [junk(), junk(), { ref: junk() }] } }]);
    const arbitraryCatalogue = pick([junk(), [junk(), { name: junk() }, { name: 5 }, null], catalogue]);
    assert.ok(Array.isArray(A.validateEmployers(arbitraryProfile, arbitraryCatalogue)));
  }
});

test('Property 16: a missing catalogue file is treated as an empty catalogue, consistently', () => {
  // Validates: Requirements 3.10
  const dir = tmp('feeds-cat-');
  try {
    for (let it = 0; it < ITER; it++) {
      const missing = path.join(dir, `missing-${it}`, 'employer-catalogue.json');
      const empty = path.join(dir, `empty-${it}.json`);
      fs.writeFileSync(empty, '[]');
      assert.deepEqual(A.loadEmployerCatalogue(missing), []);
      assert.deepEqual(A.loadEmployerCatalogue(missing), A.loadEmployerCatalogue(empty));
      const list = Array.from({ length: int(5) }, () => (rnd() < 0.4 ? { ref: pick(catalogueNames) } : goodEntry()));
      const profile = { search: { employers: list } };
      assert.deepEqual(A.validateEmployers(profile, A.loadEmployerCatalogue(missing)),
        A.validateEmployers(profile, A.loadEmployerCatalogue(empty)));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Property 20: the catalogue loader validates required fields and duplicate names without any HTTP request', () => {
  // Validates: Requirements 3.8, 3.9 (loader errors), 4.2, 4.3, 4.4
  const dir = tmp('feeds-cat20-');
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error('unexpected HTTP request'); };
  try {
    const validEntry = n => ({ name: 'Name ' + n, type: pick(A.EMPLOYER_TYPES), slug: slug(), company: 'Co ' + n });
    for (let it = 0; it < ITER; it++) {
      const file = path.join(dir, `cat-${it}.json`);
      const n = 2 + int(5);
      const data = Array.from({ length: n }, (_, j) => validEntry(j));
      // A valid catalogue loads and round-trips.
      fs.writeFileSync(file, JSON.stringify(data));
      assert.deepEqual(A.loadEmployerCatalogue(file), data);

      // Missing field: error names the file and the entry position.
      const pos = int(n);
      const field = pick(['name', 'type', 'slug', 'company']);
      const broken = data.map(e => ({ ...e }));
      if (rnd() < 0.5) delete broken[pos][field]; else broken[pos][field] = pick(['', null, undefined]);
      fs.writeFileSync(file, JSON.stringify(broken));
      assert.throws(() => A.loadEmployerCatalogue(file), err => err.message.includes(file) &&
        err.message.includes(`[${pos}]`) && err.message.includes(field));

      // Duplicate names, case-insensitively: error names the file and the duplicated name.
      const dup = data.map(e => ({ ...e }));
      const from = int(n);
      let to = int(n); if (to === from) to = (to + 1) % n;
      dup[to].name = rnd() < 0.5 ? dup[from].name.toUpperCase() : dup[from].name.toLowerCase();
      fs.writeFileSync(file, JSON.stringify(dup));
      assert.throws(() => A.loadEmployerCatalogue(file), err => err.message.includes(file) &&
        err.message.toLowerCase().includes(dup[from].name.toLowerCase()));

      // Invalid JSON and a non-array both throw naming the file.
      fs.writeFileSync(file, pick(['{nope', '', '[1,']));
      assert.throws(() => A.loadEmployerCatalogue(file), err => err.message.includes(file));
      fs.writeFileSync(file, JSON.stringify(pick([{}, 'x', 5, null])));
      assert.throws(() => A.loadEmployerCatalogue(file), err => err.message.includes(file));
    }
    assert.equal(calls, 0);
  } finally { globalThis.fetch = realFetch; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Property 29: validateCommute never throws and flags exactly a non-boolean requireStreetAddress', () => {
  // Validates: Requirements 13.1
  const values = [true, false, 0, 1, '', 'true', 'yes', null, [], [true], {}, { a: 1 }, NaN, 3.5, () => 1];
  for (let it = 0; it < ITER; it++) {
    const v = pick(values);
    const p = A.validateCommute({ commute: { requireStreetAddress: v } });
    const expectProblem = typeof v !== 'boolean';
    assert.equal(p.length, expectProblem ? 1 : 0, String(v));
    if (expectProblem) assert.match(p[0], /commute\.requireStreetAddress/);
    // Absent value, absent block, and junk profiles are fine.
    assert.deepEqual(A.validateCommute({ commute: {} }), []);
    assert.deepEqual(A.validateCommute({ commute: { mode: 'TRANSIT' } }), []);
    assert.deepEqual(A.validateCommute({}), []);
    const arbitrary = pick([junk(), { commute: junk() }, { commute: { requireStreetAddress: junk() } }]);
    assert.ok(Array.isArray(A.validateCommute(arbitrary)));
  }
  assert.deepEqual(A.validateCommute(undefined), []);
});

// ---- Property 17: drive show() through the CLI script, in-process ----

function runShow(id) {
  const script = require.resolve('../scripts/applicant.js');
  const savedArgv = process.argv;
  const savedWrite = process.stdout.write;
  const savedExit = process.exit;
  let captured = '';
  process.argv = [process.argv[0], script, 'show', id];
  process.stdout.write = chunk => { captured += chunk; return true; };
  process.exit = code => { throw new Error('process.exit(' + code + ') during show'); };
  delete require.cache[script];
  try { require(script); }
  finally {
    process.argv = savedArgv;
    process.stdout.write = savedWrite;
    process.exit = savedExit;
    delete require.cache[script];
  }
  return JSON.parse(captured);
}

test('Property 17: show includes every validateEmployers/validateCommute finding and classifies search.boards ids', () => {
  // Validates: Requirements 3.10, 3.11, 3.12, 13.2, 14.4, 14.5
  const id = `zz-prop17-${process.pid}-${Date.now()}`;
  const dir = path.join(A.APPLICANTS_DIR, id);
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  const browserIds = Boards.browserBoards().map(b => b.id);
  const feedIds = Boards.feedBoards().map(b => b.id);
  assert.ok(feedIds.length > 0, 'expected at least one feed board in the registry');
  try {
    let catalogueForShow = [];
    try { catalogueForShow = A.loadEmployerCatalogue(); } catch { /* broken catalogue is covered by task 3.5 */ }
    for (let it = 0; it < ITER; it++) {
      const unknown = Array.from({ length: int(3) }, () => `zz-unknown-${int(100000)}`);
      const boards = [
        ...Array.from({ length: int(3) }, () => pick(browserIds)),
        ...Array.from({ length: int(3) }, () => pick(feedIds)),
        ...unknown,
      ].sort(() => rnd() - 0.5);
      const employers = Array.from({ length: int(4) }, () => (rnd() < 0.4 ? pick(DEFECTS)(plainEntry()) : goodEntry()));
      const commute = { mode: 'OFF' };
      if (rnd() < 0.6) commute.requireStreetAddress = pick([true, false, 'yes', 1, null, {}]);
      const profile = {
        firstName: 'Prop', lastName: 'Seventeen', resumeFile: 'none.pdf',
        browser: { cdpPort: 19000 + int(500) },
        commute,
        search: { boards, employers },
      };
      fs.writeFileSync(path.join(dir, 'profile.js'), 'module.exports = ' + JSON.stringify(profile) + ';\n');
      const result = runShow(id);

      // Superset of every validator finding.
      const expected = [...A.validateEmployers(profile, catalogueForShow), ...A.validateCommute(profile)];
      for (const msg of expected) assert.ok(result.problems.includes(msg), `missing problem: ${msg}`);

      // Feed ids in search.boards: each named with search.employers.
      const presentFeed = [...new Set(boards.filter(b => feedIds.includes(b)))];
      for (const f of presentFeed) {
        assert.ok(result.problems.some(p => p.includes(f) && p.includes('search.employers')), `no feed problem for ${f}`);
      }
      if (!presentFeed.length) assert.ok(!result.problems.some(p => /lists feed board/.test(p)));

      // Unknown ids: one string naming exactly the unknown ids, never a feed or browser id.
      const unknownProblems = result.problems.filter(p => p.startsWith('search.boards has unknown board(s):'));
      const expectedUnknown = [...new Set(unknown)];
      if (!expectedUnknown.length) assert.equal(unknownProblems.length, 0);
      else {
        assert.equal(unknownProblems.length, 1);
        const listed = unknownProblems[0].match(/unknown board\(s\): (.*?)\. Available:/)[1].split(', ');
        assert.deepEqual(new Set(listed), new Set(expectedUnknown));
      }

      // boards.available / boards.feed partition the registry by kind.
      const idOf = s => s.split(' ')[0];
      assert.deepEqual(result.boards.available.map(idOf).sort(), [...browserIds].sort());
      assert.deepEqual(result.boards.feed.map(idOf).sort(), [...feedIds].sort());
      assert.deepEqual([...browserIds, ...feedIds].sort(), Boards.list().map(b => b.id).sort());
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
