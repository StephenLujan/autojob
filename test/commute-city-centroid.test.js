// Unit tests: city-centroid commute handling for feed jobs (Requirements 11.9, 13.16)
const test = require('node:test');
const assert = require('node:assert');
const CC = require('../scripts/check_commute');
const C = require('../scripts/lib/commute');

const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = () => { throw new Error('fetch must not be called'); }; });
test.after(() => { globalThis.fetch = realFetch; });

const CFG = { mode: 'TRANSIT', origin: 'Home', maxMinutes: 45, maxTransfers: 1 };
const feedJob = (o = {}) => ({ jobId: 'greenhouse:1', board: 'greenhouse', title: 'T', company: 'Acme', location: 'Baltimore, MD', ...o });
const browserJob = (o = {}) => ({ jobId: 'indeed:1', board: 'indeed', title: 'T', company: 'Acme', location: 'Baltimore, MD 21201', ...o });

function recorder(impl) {
  const calls = [];
  const fn = async (dest, cfg) => { calls.push(dest); return impl(dest, cfg); };
  fn.calls = calls;
  return fn;
}
const measured = (o = {}) => ({ mode: 'TRANSIT', minutes: 30, miles: 5, transfers: 0, lines: 'A', ...o });
async function run(job, routeFn, cfg = CFG) {
  const jobs = [job];
  const r = await CC.checkAndStore(jobs, job, cfg, routeFn);
  assert.strictEqual(job.commute, r);
  return r;
}

test('feed job in limit: routed to the location text, city-centroid, reachable true', async () => {
  const fn = recorder(() => measured());
  const r = await run(feedJob(), fn);
  assert.deepStrictEqual(fn.calls, ['Baltimore, MD']);
  assert.strictEqual(r.precision, 'city-centroid');
  assert.strictEqual(r.destination, 'Baltimore, MD');
  assert.strictEqual(r.reachable, true);
});

test('feed job over the limit: Provisional, never reachable false', async () => {
  const r = await run(feedJob(), recorder(() => measured({ minutes: 90 })));
  assert.strictEqual(r.reachable, null);
  assert.strictEqual(r.needsAddress, true);
  assert.strictEqual(r.precision, 'city-centroid');
  assert.match(r.reason, /^Provisional:/);
});

test('feed job with too many transfers: Provisional', async () => {
  const r = await run(feedJob(), recorder(() => measured({ transfers: 3 })));
  assert.strictEqual(r.reachable, null);
  assert.strictEqual(r.needsAddress, true);
  assert.match(r.reason, /^Provisional:/);
});

test('feed job with no route: Provisional', async () => {
  const r = await run(feedJob(), recorder(() => ({ mode: 'TRANSIT', minutes: null, miles: null, transfers: null, lines: '', reachable: false, reason: 'No transit route found' })));
  assert.strictEqual(r.reachable, null);
  assert.strictEqual(r.needsAddress, true);
  assert.match(r.reason, /^Provisional:/);
});

test('feed job with thrown routing error: Provisional carrying the message', async () => {
  const r = await run(feedJob(), recorder(() => { throw new Error('boom'); }));
  assert.strictEqual(r.reachable, null);
  assert.strictEqual(r.needsAddress, true);
  assert.strictEqual(r.precision, 'city-centroid');
  assert.strictEqual(r.reason, 'Provisional: boom');
});

test('--set-address afterward replaces a Provisional record with a strict street record', async () => {
  const job = feedJob();
  const jobs = [job];
  await CC.checkAndStore(jobs, job, CFG, recorder(() => measured({ minutes: 90 })));
  assert.strictEqual(job.commute.reachable, null);
  // what main() does for --set-address
  job.resolvedAddress = '1 Main St, Baltimore, MD 21201';
  job.addressResolved = true;
  const fn = recorder(() => measured({ minutes: 90 }));
  const r = await CC.checkAndStore(jobs, job, CFG, fn);
  assert.deepStrictEqual(fn.calls, ['1 Main St, Baltimore, MD 21201']);
  assert.strictEqual(r.precision, 'street');
  assert.strictEqual(r.reachable, false);
  assert.ok(!r.needsAddress);
  assert.strictEqual(job.commute, r);
});

test('remote jobs are skipped by the checker', () => {
  assert.strictEqual(CC.isRemote(feedJob({ workplace: 'remote' })), true);
  assert.strictEqual(CC.isRemote(feedJob({ location: 'Remote - US' })), true);
  assert.strictEqual(CC.isRemote(feedJob()), false);
});

test('rejudge leaves a Strict_Rejection untouched', () => {
  const rej = { mode: 'TRANSIT', minutes: null, reachable: false, needsAddress: true, precision: null, destination: null };
  assert.strictEqual(C.rejudge(CFG, rej, 'onsite'), rej);
});

test('rejudge of a Provisional / city-centroid record never becomes reachable false', () => {
  const prov = { mode: 'TRANSIT', minutes: 90, miles: 5, transfers: 0, reachable: null, needsAddress: true, precision: 'city-centroid', reason: 'Provisional: x' };
  const r = C.rejudge(CFG, prov, 'onsite');
  assert.strictEqual(r.reachable, null);
  assert.strictEqual(r.needsAddress, true);
  assert.strictEqual(r.precision, 'city-centroid');
  const city = { mode: 'TRANSIT', minutes: 90, miles: 5, transfers: 0, reachable: true, precision: 'city-centroid' };
  assert.strictEqual(C.rejudge(CFG, city, 'hybrid').reachable, null);
  const ok = C.rejudge(CFG, { ...city, minutes: 20 }, 'hybrid');
  assert.strictEqual(ok.reachable, true);
});

test('non-feed job keeps zip-centroid precision and company+location destination', async () => {
  const fn = recorder(() => measured());
  const r = await run(browserJob(), fn);
  assert.deepStrictEqual(fn.calls, ['Acme, Baltimore, MD 21201']);
  assert.strictEqual(r.precision, 'zip-centroid');
  assert.strictEqual(r.reachable, true);
});

test('non-feed job over limit or without a route stays reachable false', async () => {
  const over = await run(browserJob(), recorder(() => measured({ minutes: 90 })));
  assert.strictEqual(over.reachable, false);
  assert.strictEqual(over.precision, 'zip-centroid');
  assert.ok(!over.needsAddress);
  const none = await run(browserJob(), recorder(() => ({ mode: 'TRANSIT', minutes: null, miles: null, transfers: null, reachable: false, reason: 'No transit route found' })));
  assert.strictEqual(none.reachable, false);
  const xfers = await run(browserJob(), recorder(() => measured({ transfers: 3 })));
  assert.strictEqual(xfers.reachable, false);
});

test('non-feed thrown routing error stays a plain error record (reachable null, no needsAddress)', async () => {
  const r = await run(browserJob(), recorder(() => { throw new Error('boom'); }));
  assert.strictEqual(r.reachable, null);
  assert.strictEqual(r.reason, 'boom');
  assert.ok(!r.needsAddress);
});
