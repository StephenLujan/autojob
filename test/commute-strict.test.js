// Unit tests: Strict_Mode (commute.requireStreetAddress) (Requirements 11.12, 13.4-13.9)
const test = require('node:test');
const assert = require('node:assert');
const CC = require('../scripts/check_commute');
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = () => { throw new Error('fetch must not be called'); }; });
test.after(() => { globalThis.fetch = realFetch; });
const CFG = { mode: 'TRANSIT', origin: 'Home', maxMinutes: 45, maxTransfers: 1, requireStreetAddress: true };
const feedJob = (o = {}) => ({ jobId: 'greenhouse:1', board: 'greenhouse', title: 'T', company: 'Acme', location: 'Baltimore, MD', ...o });
const browserJob = (o = {}) => ({ jobId: 'indeed:1', board: 'indeed', title: 'T', company: 'Acme', location: 'Baltimore, MD 21201', ...o });
function recorder() {
  const calls = [];
  const fn = async dest => { calls.push(dest); return { mode: 'TRANSIT', minutes: 30, miles: 5, transfers: 0, lines: 'A' }; };
  fn.calls = calls;
  return fn;
}
async function run(job, fn, cfg = CFG) {
  const jobs = [job];
  const r = await CC.checkAndStore(jobs, job, cfg, fn);
  assert.strictEqual(job.commute, r);
  return r;
}
for (const [name, mk] of [['feed job', feedJob], ['non-feed job', browserJob]]) {
  test(`strict: ${name} without street address gets a Strict_Rejection and no routing call`, async () => {
    const fn = recorder();
    const r = await run(mk(), fn);
    assert.strictEqual(fn.calls.length, 0);
    assert.strictEqual(r.reachable, false);
    assert.strictEqual(r.needsAddress, true);
    assert.strictEqual(r.precision, null);
    assert.strictEqual(r.destination, null);
    assert.match(r.reason, /street address/);
    assert.match(r.reason, /requireStreetAddress/);
    assert.ok(CC.isStrictRejection(r));
  });
}
test('strict: remote job is not selected, so it gets no record', () => {
  const jobs = [feedJob({ jobId: 'greenhouse:2', workplace: 'remote' }), browserJob({ jobId: 'indeed:2', location: 'Remote' })];
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, CFG), []);
  assert.deepStrictEqual(CC.selectToCheck(jobs, jobs.map(j => j.jobId), false, CFG), []);
  assert.ok(jobs.every(j => !j.commute));
});
for (const v of ['true', 1, 'yes', null, undefined, false]) {
  test(`strict: value ${JSON.stringify(v)} is treated as off`, async () => {
    const cfg = { ...CFG, requireStreetAddress: v };
    assert.strictEqual(CC.strictOn(cfg), false);
    const fn = recorder();
    const r = await run(browserJob(), fn, cfg);
    assert.strictEqual(fn.calls.length, 1);
    assert.strictEqual(r.precision, 'zip-centroid');
    assert.ok(!CC.isStrictRejection(r));
  });
}
test('strict: only true turns it on', () => assert.strictEqual(CC.strictOn(CFG), true));
test('--set-address replaces a Strict_Rejection with a street record', async () => {
  const job = feedJob();
  const jobs = [job];
  await CC.checkAndStore(jobs, job, CFG, recorder());
  assert.ok(CC.isStrictRejection(job.commute));
  // what --set-address does before routing
  job.resolvedAddress = '1 Main St, Baltimore, MD 21201'; job.addressResolved = true; job.addressSource = 'manual-lookup';
  const fn = recorder();
  const r = await CC.checkAndStore(jobs, job, CFG, fn);
  assert.deepStrictEqual(fn.calls, ['1 Main St, Baltimore, MD 21201']);
  assert.strictEqual(job.commute, r);
  assert.strictEqual(r.precision, 'street');
  assert.strictEqual(r.reachable, true);
  assert.ok(!r.needsAddress);
});
test('default scope skips a Strict_Rejection until a resolvedAddress arrives, then re-includes it', async () => {
  const job = browserJob();
  const jobs = [job];
  await CC.checkAndStore(jobs, job, CFG, recorder());
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, CFG), []);
  job.resolvedAddress = '2 Elm St, Baltimore, MD 21201';
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, CFG).map(j => j.jobId), [job.jobId]);
  const r = await CC.checkAndStore(jobs, job, CFG, recorder());
  assert.strictEqual(r.precision, 'street');
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, CFG), []);
});
test('default scope re-routes a job routed to a ZIP point once it has a street address', async () => {
  const cfg = { ...CFG, requireStreetAddress: false };
  const job = browserJob();
  const jobs = [job];
  await CC.checkAndStore(jobs, job, cfg, recorder());
  assert.strictEqual(job.commute.precision, 'zip-centroid');
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, cfg), []);
  job.resolvedAddress = '3 Oak St, Baltimore, MD 21201';
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, cfg).map(j => j.jobId), [job.jobId]);
  const r = await CC.checkAndStore(jobs, job, cfg, recorder());
  assert.strictEqual(r.precision, 'street');
  assert.deepStrictEqual(CC.selectToCheck(jobs, [], false, cfg), []);
  const remote = browserJob({ jobId: 'indeed:3', location: 'Remote', resolvedAddress: '4 Pine St, Baltimore, MD 21201',
    commute: { mode: 'TRANSIT', reachable: true, precision: 'zip-centroid' } });
  assert.deepStrictEqual(CC.selectToCheck([remote], [], false, cfg), []);
});