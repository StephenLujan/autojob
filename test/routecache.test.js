// lib/routecache.js and check_commute.js --dry-run / --refresh. A fake routeFn stands in
// for Google Routes; no test makes a network request.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const RC = require('../scripts/lib/routecache');
const CC = require('../scripts/check_commute');
const ROOT = path.resolve(__dirname, '..');

function tmpPaths(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-routes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}
const cfg = { mode: 'TRANSIT', origin: '1 Home St, Baltimore, MD', arriveBy: '09:00', timeZone: 'America/New_York', maxMinutes: 45, maxTransfers: 0 };
const DAY = 24 * 60 * 60 * 1000;
function fakeRoute() {
  const calls = [];
  const fn = async (destination, c) => { calls.push(destination); return { mode: c.mode, minutes: 20 + calls.length, miles: 3, transfers: 0, lines: '22' }; };
  return { fn, calls };
}

test('miss, then hit; a different destination or rule is a miss', async t => {
  const paths = tmpPaths(t);
  const f = fakeRoute();
  let now = Date.parse('2026-11-26T12:00:00Z');
  const { route, stats } = RC.wrap(f.fn, { paths, cfg, now: () => now });
  const first = await route('36 Light St, Baltimore, MD', cfg);
  const again = await route('36 Light St, Baltimore, MD', cfg);
  assert.equal(first.minutes, 21);
  assert.equal(again.minutes, 21);
  assert.equal(again.fromCache, '2026-11-26T12:00:00.000Z');
  assert.deepEqual(stats, { hits: 1, calls: 1 });
  await route('1 Other St, Baltimore, MD', cfg);
  await route('36 Light St, Baltimore, MD', { ...cfg, arriveBy: '08:00' });
  await route('36 Light St, Baltimore, MD', { ...cfg, mode: 'WALK' });
  assert.deepEqual(stats, { hits: 1, calls: 4 });
  // The trip date is not in the key: a week later, a new wrap (a new run) still hits.
  now += 7 * DAY;
  const next = RC.wrap(f.fn, { paths, cfg, now: () => now });
  await next.route('36 Light St, Baltimore, MD', cfg);
  assert.deepEqual(next.stats, { hits: 1, calls: 0 });
  assert.equal(f.calls.length, 4);
});

test('entries expire after 30 days and are dropped from the file', async t => {
  const paths = tmpPaths(t);
  const f = fakeRoute();
  let now = Date.parse('2026-11-01T12:00:00Z');
  await RC.wrap(f.fn, { paths, cfg, now: () => now }).route('A St', cfg);
  now += 30 * DAY - 1;
  assert.equal(RC.peek(paths, 'A St', cfg, now), true);
  const before = RC.wrap(f.fn, { paths, cfg, now: () => now });
  await before.route('A St', cfg);
  assert.deepEqual(before.stats, { hits: 1, calls: 0 });
  now += 1;
  assert.equal(RC.peek(paths, 'A St', cfg, now), false);
  await RC.wrap(f.fn, { paths, cfg, now: () => now }).route('B St', cfg);
  const file = JSON.parse(fs.readFileSync(path.join(paths.jobsDir, 'route-cache.json'), 'utf8'));
  assert.deepEqual(Object.keys(file), [RC.keyOf('B St', cfg)]);
});

test('refresh bypasses the cache and stores the new route', async t => {
  const paths = tmpPaths(t);
  const f = fakeRoute();
  await RC.wrap(f.fn, { paths, cfg }).route('A St', cfg);
  const r = RC.wrap(f.fn, { paths, cfg, refresh: true });
  const fresh = await r.route('A St', cfg);
  assert.equal(fresh.minutes, 22);
  assert.deepEqual(r.stats, { hits: 0, calls: 1 });
  assert.equal((await RC.wrap(f.fn, { paths, cfg }).route('A St', cfg)).minutes, 22);
});

test('errors are not cached', async t => {
  const paths = tmpPaths(t);
  let fail = true;
  const fn = async () => { if (fail) throw new Error('Routes API 500'); return { minutes: 5 }; };
  const w = RC.wrap(fn, { paths, cfg });
  await assert.rejects(w.route('A St', cfg), /500/);
  fail = false;
  assert.equal((await w.route('A St', cfg)).minutes, 5);
  assert.deepEqual(w.stats, { hits: 0, calls: 2 });
});

test('routing preference and billing tier follow the request check_commute.js sends', () => {
  assert.equal(RC.routingPreference(cfg), 'FEWER_TRANSFERS');
  assert.equal(RC.routingPreference({ mode: 'DRIVE', arriveBy: '09:00', maxMinutes: { onsite: 40, hybrid: 60 } }), 'TRAFFIC_AWARE@60');
  assert.equal(RC.routingPreference({ mode: 'DRIVE' }), 'TRAFFIC_UNAWARE');
  assert.equal(RC.billingTier({ mode: 'DRIVE', arriveBy: '09:00' }), 'traffic-aware');
  assert.equal(RC.billingTier({ mode: 'DRIVE' }), 'basic');
  assert.equal(RC.billingTier(cfg), 'basic');
  assert.notEqual(RC.keyOf('A', { mode: 'DRIVE', arriveBy: '09:00', maxMinutes: 40 }), RC.keyOf('A', { mode: 'DRIVE', arriveBy: '09:00', maxMinutes: 60 }));
});

test('cachedRoute stores current limits with a cached route', async t => {
  const paths = tmpPaths(t);
  const f = fakeRoute();
  await CC.cachedRoute(paths, cfg, { routeFn: f.fn }).routeFn('A St', cfg);
  const later = { ...cfg, maxMinutes: 60 };
  const c = CC.cachedRoute(paths, later, { routeFn: f.fn });
  const r = await c.routeFn('A St', later);
  assert.equal(r.limits.maxMinutes, 60);
  assert.deepEqual(c.stats, { hits: 1, calls: 0 });
});

const job = (id, extra) => ({ jobId: `indeed:${id}`, board: 'indeed', nativeId: id, title: `T${id}`, company: 'C', location: 'Baltimore, MD', status: 'new', ...extra });

test('dryRun counts requests, cache hits and street-less jobs without any request', async t => {
  const paths = tmpPaths(t);
  const f = fakeRoute();
  await RC.wrap(f.fn, { paths, cfg }).route('1 Cached St', cfg);
  const jobs = [job('a', { resolvedAddress: '1 Cached St' }), job('b', { resolvedAddress: '2 New St' }), job('c', { resolvedAddress: '2 New St' })];
  const r = CC.dryRun(paths, jobs, jobs, cfg);
  assert.equal(r.text, 'Would check 3 job(s): 1 Routes request(s), 2 from the cache, billed at the basic tier.');
  assert.equal(CC.dryRun(paths, jobs, jobs, cfg, { refresh: true }).requests, 3);
  const strict = CC.dryRun(paths, [job('d')], [job('d')], { ...cfg, requireStreetAddress: true });
  assert.deepEqual([strict.requests, strict.noRequest], [0, 1]);
  assert.equal(f.calls.length, 1);
});

test('check_commute.js --dry-run makes no request and writes nothing', t => {
  const paths = tmpPaths(t);
  const jobs = [job('a', { resolvedAddress: '36 Light St, Baltimore, MD' }), job('b')];
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
  const before = fs.readFileSync(paths.jobs, 'utf8');
  const preload = path.join(paths.dir, 'preload.js');
  fs.writeFileSync(preload, `
    globalThis.fetch = () => { process.stderr.write('FETCH CALLED\\n'); process.exit(9); };
    require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
      () => ({ id: 't', profile: { commute: ${JSON.stringify({ ...cfg, mode: 'DRIVE' })} }, paths: ${JSON.stringify(paths)}, argv: process.argv.slice(2) });`);
  const env = { ...process.env, AUTOJOB_NO_NOTIFY: '1' };
  for (const k of ['AUTOJOB_APPLICANT', 'CDP_URL', 'GOOGLE_MAPS_API_KEY']) delete env[k];
  const r = spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/check_commute.js'), '--all', '--dry-run'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'Would check 2 job(s): 2 Routes request(s), 0 from the cache, billed at the traffic-aware tier.');
  assert.equal(fs.readFileSync(paths.jobs, 'utf8'), before);
  assert.equal(fs.existsSync(path.join(paths.jobsDir, 'route-cache.json')), false);
});
