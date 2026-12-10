// Property tests 24-28 and 30: commute handling for feed jobs (hand-rolled randomized loops).
// Validates: Requirements 6.3-6.12, 13.4-13.14
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const C = require('../scripts/lib/commute');
const CC = require('../scripts/check_commute');
const RA = require('../scripts/resolve_addresses');
const { commuteBadge, commuteStats } = require('../scripts/jobs');

const ROOT = path.resolve(__dirname, '..');
const N = 150;
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = () => { throw new Error('fetch must not be called'); }; });
test.after(() => { globalThis.fetch = realFetch; });

const int = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = arr => arr[int(0, arr.length - 1)];
const maybe = (p = 0.5) => Math.random() < p;
const word = () => pick(['Alpha', 'Beta', 'Gamma', 'Delta', 'Omega', 'Zed']) + int(0, 99);

const FEED = ['greenhouse', 'lever', 'ashby'];
const BROWSER = ['indeed', 'mwejobs'];
const kindOf = board => (FEED.includes(board) ? 'feed' : 'browser');

function randCfg(over = {}) {
  const cfg = { mode: pick(['TRANSIT', 'DRIVE']), origin: 'Home', maxTransfers: int(0, 2) };
  cfg.maxMinutes = maybe() ? int(10, 90) : { onsite: int(10, 60), hybrid: int(20, 90) };
  if (maybe(0.3)) cfg.maxMiles = int(3, 40);
  return { ...cfg, ...over };
}
function randJob(over = {}) {
  const board = pick([...FEED, ...BROWSER]);
  const j = { jobId: `${board}:${int(1, 1e6)}`, board, title: word(), company: word(), location: `${word()}, MD`, status: 'new' };
  if (maybe(0.2)) j.workplaceHint = pick(['onsite', 'hybrid']);
  return { ...j, ...over };
}
function randMeasured() {
  if (maybe(0.15)) return { mode: 'TRANSIT', minutes: null, miles: null, transfers: null, lines: '', reason: 'No transit route found' };
  return { mode: 'TRANSIT', minutes: int(1, 150), miles: int(1, 60), transfers: int(0, 4), lines: 'A' };
}
function recorder(result) {
  const calls = [];
  const fn = async (dest, cfg) => {
    calls.push(dest);
    if (typeof result === 'function') return result(dest, cfg);
    return result;
  };
  fn.calls = calls;
  return fn;
}

// Property 24
test('Property 24: destinationFor picks city-centroid only for an addressless feed job', () => {
  for (let i = 0; i < N; i++) {
    const cfg = randCfg(maybe(0.3) ? { requireStreetAddress: false } : {});
    const job = randJob();
    const kind = kindOf(job.board);
    const r = C.destinationFor(job, kind, cfg);
    assert.strictEqual(r.hasStreetAddress, false);
    if (kind === 'feed') {
      assert.deepStrictEqual([r.destination, r.precision], [job.location, 'city-centroid']);
    } else {
      assert.deepStrictEqual([r.destination, r.precision], [`${job.company}, ${job.location}`, 'zip-centroid']);
    }
    // With an address, the board kind makes no difference and precision is street.
    const withRes = { ...job, resolvedAddress: `${int(1, 999)} ${word()} St, ${job.location}` };
    const withAddr = { ...job, address: `${int(1, 999)} ${word()} St` };
    for (const [j, dest] of [[withRes, withRes.resolvedAddress], [withAddr, `${withAddr.address}, ${job.location}`]]) {
      const a = C.destinationFor(j, 'feed', cfg), b = C.destinationFor(j, 'browser', cfg);
      assert.deepStrictEqual(a, b);
      assert.deepStrictEqual([a.destination, a.precision, a.hasStreetAddress], [dest, 'street', true]);
    }
  }
});

// Property 25
test('Property 25: city-centroid is never hard-unreachable, live or re-judged; routing error becomes Provisional', async () => {
  for (let i = 0; i < N; i++) {
    const cfg = randCfg();
    const job = randJob({ board: pick(FEED) });
    const measured = randMeasured();
    const jobs = [job];
    const fn = recorder(measured);
    const r = await CC.checkAndStore(jobs, job, cfg, fn);
    assert.strictEqual(r.precision, 'city-centroid');
    assert.strictEqual(fn.calls.length, 1);
    assert.strictEqual(fn.calls[0], job.location);
    assert.notStrictEqual(r.reachable, false);
    if (r.reachable === true) {
      assert.ok(measured.minutes != null);
    } else {
      assert.strictEqual(r.reachable, null);
      assert.strictEqual(r.needsAddress, true);
      assert.match(r.reason, /^Provisional:/);
    }
    // Re-judge for any workplace never yields false.
    const stored = { ...measured, ...r };
    for (const wp of ['onsite', 'hybrid', 'remote', null]) {
      const rj = C.rejudge(cfg, stored, wp);
      assert.notStrictEqual(rj.reachable, false);
      if (rj.reachable === null) assert.match(rj.reason, /^Provisional:/);
    }
    // A thrown routing error becomes Provisional.
    const j2 = randJob({ board: pick(FEED) });
    const msg = `boom ${word()}`;
    const r2 = await CC.checkAndStore([j2], j2, cfg, async () => { throw new Error(msg); });
    assert.strictEqual(r2.reachable, null);
    assert.strictEqual(r2.needsAddress, true);
    assert.strictEqual(r2.reason, `Provisional: ${msg}`);
    // Strict_Rejection re-judged is returned unchanged.
    const sr = { reachable: false, needsAddress: true, precision: null, minutes: null, reason: 'x' };
    assert.strictEqual(C.rejudge(cfg, sr, pick(['onsite', 'hybrid', null])), sr);
  }
});

// Property 26
test('Property 26: --set-address yields a strict street-precision record, whatever the prior record', async () => {
  const priors = () => pick([
    undefined,
    { reachable: false, needsAddress: true, precision: null, minutes: null, destination: null, reason: 'strict' },
    { reachable: null, needsAddress: true, precision: 'city-centroid', reason: 'Provisional: x' },
    { reachable: true, minutes: 20, precision: 'zip-centroid' },
    { reachable: null, reason: 'err', precision: 'street' },
  ]);
  for (let i = 0; i < N; i++) {
    const cfg = randCfg({ requireStreetAddress: maybe() ? true : undefined });
    const job = randJob({ commute: priors() });
    const jobs = [job];
    const address = `${int(1, 999)} ${word()} St, Baltimore, MD 21201`;
    // Same sequence --set-address performs in check_commute.js main().
    job.resolvedAddress = address; job.addressResolved = true; job.addressSource = 'manual-lookup';
    const measured = randMeasured();
    const fn = recorder(measured);
    const r = await CC.checkAndStore(jobs, job, cfg, fn);
    assert.strictEqual(job.commute, r);
    assert.strictEqual(fn.calls.length, 1);
    assert.strictEqual(fn.calls[0], address);
    assert.strictEqual(r.precision, 'street');
    assert.ok(!r.needsAddress);
    assert.strictEqual(typeof r.reachable, 'boolean');
    const expected = C.judge(cfg, measured, C.workplaceOf(job));
    assert.strictEqual(r.reachable, expected.reachable);
    assert.ok(!CC.isStrictRejection(r) && !CC.isProvisional(r));
  }
});

// Property 27
test('Property 27: remote jobs are skipped by default scope; stats and list --reachable exclude non-true outcomes', () => {
  for (let i = 0; i < N; i++) {
    const cfg = randCfg(maybe() ? { requireStreetAddress: maybe() } : {});
    const jobs = [];
    for (let k = 0; k < int(1, 8); k++) {
      jobs.push(randJob({ jobId: `${pick([...FEED, ...BROWSER])}:r${k}${i}` }));
    }
    const remote = jobs.filter(() => maybe());
    for (const j of remote) {
      if (maybe()) j.workplace = 'remote'; else j.location = `Remote${maybe() ? ', US' : ''}`;
    }
    const sel = CC.selectToCheck(jobs, [], maybe(), cfg);
    for (const j of remote) assert.ok(!sel.includes(j));
  }
  // stats: a Strict_Rejection counts only in noStreetAddress.
  for (let i = 0; i < N; i++) {
    const kinds = ['street', 'city', 'zip', 'strict', 'prov', 'unreach', 'err', 'none'];
    const jobs = [];
    const expected = { reachableStreet: 0, reachableCityOnly: 0, reachableZipOnly: 0, unreachable: 0, unchecked: 0, error: 0, noStreetAddress: 0 };
    for (let k = 0; k < int(1, 20); k++) {
      const kind = pick(kinds);
      const commute = {
        street: { reachable: true, minutes: 10, precision: 'street' },
        city: { reachable: true, minutes: 10, precision: 'city-centroid' },
        zip: { reachable: true, minutes: 10, precision: 'zip-centroid' },
        strict: { reachable: false, needsAddress: true, precision: null, reason: 'no addr' },
        prov: { reachable: null, needsAddress: true, precision: 'city-centroid', reason: 'Provisional: x' },
        unreach: { reachable: false, precision: 'street', reason: 'far' },
        err: { reachable: null, precision: 'street', reason: 'e' },
        none: undefined,
      }[kind];
      jobs.push({ commute });
      const key = { street: 'reachableStreet', city: 'reachableCityOnly', zip: 'reachableZipOnly', strict: 'noStreetAddress',
        prov: 'error', unreach: 'unreachable', err: 'error', none: 'unchecked' }[kind];
      expected[key]++;
    }
    assert.deepStrictEqual(commuteStats(jobs), expected);
  }
  // list --reachable: only reachable === true jobs are listed.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop-feeds-commute-'));
  try {
    const outcomes = [
      { reachable: true, minutes: 10, precision: 'street' }, { reachable: true, minutes: 10, precision: 'city-centroid' },
      { reachable: false, needsAddress: true, precision: null, reason: 's' }, { reachable: null, needsAddress: true, precision: 'city-centroid', reason: 'p' },
      { reachable: false, precision: 'street', reason: 'far' }, undefined,
    ];
    const list = [];
    for (let k = 0; k < 120; k++) {
      const commute = pick(outcomes);
      list.push({ jobId: `x:${k}`, board: 'x', nativeId: String(k), title: `T${k}`, company: 'C', location: 'L', status: 'new', commute });
    }
    const file = path.join(dir, 'jobs.json');
    fs.writeFileSync(file, JSON.stringify(list));
    const preload = path.join(dir, 'preload.js');
    fs.writeFileSync(preload, `
      const fs = require('fs');
      require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
        () => ({ id: 't', paths: {}, argv: process.argv.slice(2) });
      require(${JSON.stringify(path.join(ROOT, 'scripts/lib/jobstore.js'))}).loadJobs =
        () => JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
    `);
    const r = spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), 'list', '--reachable', '--all'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const want = list.filter(j => j.commute && j.commute.reachable === true);
    assert.match(r.stdout, new RegExp(`${want.length} job\\(s\\)`));
    for (const j of list) {
      const re = new RegExp(`${j.jobId.replace(':', ':')}(\\s|$)`);
      assert.strictEqual(re.test(r.stdout), !!(j.commute && j.commute.reachable === true), j.jobId);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Property 28
test('Property 28: commuteBadge is deterministic by precision and outcome', () => {
  for (let i = 0; i < N; i++) {
    const minutes = int(1, 120), transfers = int(0, 3), reason = `why ${word()}`;
    const t = transfers ? `/${transfers}t` : '';
    const cases = [
      [{ reachable: false, needsAddress: true, precision: null, reason }, 'no street address'],
      [{ reachable: true, minutes, transfers, precision: 'city-centroid' }, `${minutes}min${t}(city!)`],
      [{ reachable: true, minutes, transfers, precision: 'zip-centroid' }, `${minutes}min${t}(zip!)`],
      [{ reachable: true, minutes, transfers, precision: 'street' }, `${minutes}min${t}`],
      [{ reachable: false, precision: 'street', reason }, `X ${reason}`],
      [{ reachable: null, needsAddress: true, precision: 'city-centroid', reason }, `? ${reason}`],
      [{ reachable: null, precision: 'street', reason }, `? ${reason}`],
    ];
    for (const [commute, want] of cases) {
      assert.strictEqual(commuteBadge({ commute }), want);
      assert.strictEqual(commuteBadge({ commute: { ...commute } }), want);
    }
    assert.strictEqual(commuteBadge({}), 'commute:unchecked');
  }
});

// Property 30
test('Property 30: strict mode makes zero routing calls, and a later address re-enters both default scopes', async () => {
  for (let i = 0; i < N; i++) {
    const cfg = randCfg({ requireStreetAddress: true });
    const board = pick([...FEED, ...BROWSER]);
    const job = randJob({ board, jobId: `${board}:p30-${i}` });
    const jobs = [job];
    const fn = recorder(randMeasured());
    const r = await CC.checkAndStore(jobs, job, cfg, fn);
    assert.strictEqual(fn.calls.length, 0);
    assert.strictEqual(r.reachable, false);
    assert.strictEqual(r.needsAddress, true);
    assert.strictEqual(r.precision, null);
    assert.match(r.reason, /requireStreetAddress/);
    assert.ok(CC.isStrictRejection(r));
    // Without an address it is not re-checked in the default scope.
    assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, cfg), []);
    // Address arrives (resolve_addresses.js or the feed fetcher).
    const before = RA.selectTargets(jobs, {});
    job.resolvedAddress = `${int(1, 999)} ${word()} St, Baltimore, MD 21201`;
    assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, cfg).map(j => j.jobId), [job.jobId]);
    const wasTarget = RA.selectTargets([{ ...job, resolvedAddress: undefined }], {}).targets.length;
    assert.strictEqual(before.targets.length, wasTarget);
    if (board === 'indeed') {
      // No saved text: the default resolve scope includes the Strict_Rejection.
      assert.strictEqual(RA.selectTargets(jobs, {}).targets.length, 1);
      job.addressResolved = true;
      // An address attempt no longer excludes a job without saved text.
      assert.strictEqual(RA.selectTargets(jobs, {}).targets.length, 1);
      // Saved text: never loaded again.
      assert.strictEqual(RA.selectTargets(jobs, { hasText: () => true }).targets.length, 0);
    } else if (board === 'mwejobs') {
      // MWEJobs can't rebuild a job URL from its id: skipped and counted.
      const s = RA.selectTargets(jobs, {});
      assert.strictEqual(s.targets.length, 0);
      assert.strictEqual(s.skippedNoJobUrl, 1);
    } else {
      const s = RA.selectTargets(jobs, { all: true });
      assert.strictEqual(s.targets.length, 0);
      assert.strictEqual(s.skippedFeedJobs, 1);
    }
    // Provisional records re-enter once an address exists too.
    const prov = randJob({ board: pick(FEED), commute: { reachable: null, needsAddress: true, precision: 'city-centroid', reason: 'Provisional: x' } });
    assert.deepStrictEqual(CC.selectToCheck([prov], [], false, randCfg()), []);
    prov.resolvedAddress = '1 Main St, Baltimore, MD 21201';
    assert.strictEqual(CC.selectToCheck([prov], [], false, randCfg()).length, 1);
    // Routing then judges it as a street address.
    const fn2 = recorder(randMeasured());
    const r2 = await CC.checkAndStore([job], job, cfg, fn2);
    assert.strictEqual(fn2.calls.length, 1);
    assert.strictEqual(r2.precision, 'street');
  }
});
