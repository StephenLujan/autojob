// fetch_feeds runFeeds: a 429's Retry-After pauses that feed type across runs
// (lib/guards.js), so a second run inside the pause makes no request for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runFeeds } = require('../scripts/fetch_feeds.js');

const realFetch = globalThis.fetch;
const realErr = console.error;
test.before(() => { globalThis.fetch = () => { throw new Error('unstubbed network request'); }; });
test.after(() => { globalThis.fetch = realFetch; console.error = realErr; });

function makeCtx(t, employers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feeds-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  return { id: 'tester', paths, profile: { search: { titles: ['engineer'], locations: ['Baltimore, MD'], employers } } };
}

const res = (status, data, headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: k => headers[String(k).toLowerCase()] ?? null },
  json: async () => data,
});

/** Greenhouse "limited" answers 429 (retry-after from `retryAfter`); Lever "fine" answers one job. */
function stub(retryAfter) {
  const calls = [];
  const fn = async url => {
    calls.push(url);
    if (url.includes('greenhouse')) return res(429, {}, retryAfter === undefined ? {} : { 'retry-after': retryAfter });
    return res(200, [{ id: 'l1', text: 'Software Engineer', categories: { location: 'Baltimore, MD' }, hostedUrl: 'https://jobs.lever.co/fine/l1', descriptionPlain: '' }]);
  };
  fn.calls = calls;
  return fn;
}
const employers = [
  { type: 'greenhouse', slug: 'limited', company: 'Limited Co' },
  { type: 'lever', slug: 'fine', company: 'Fine Co' },
];
const quiet = async fn => { console.error = () => {}; try { return await fn(); } finally { console.error = realErr; } };
const T0 = Date.UTC(2026, 10, 26, 15, 0, 0);

test('a 429 with retry-after 120 pauses that type for 120 s in later runs, then lifts', async t => {
  const ctx = makeCtx(t, employers);
  const first = stub('120');
  const r1 = await quiet(() => runFeeds(ctx, { fetchImpl: first, catalogue: [], now: T0 }));
  assert.equal(r1.employers[0].error.code, 'rate-limited');
  assert.equal(first.calls.filter(u => u.includes('greenhouse')).length, 1);
  const guard = JSON.parse(fs.readFileSync(path.join(ctx.paths.dir, 'guard', 'greenhouse.json'), 'utf8'));
  assert.equal(guard.blockedUntil, T0 + 120000);
  assert.equal(guard.blockedReason, 'rate-limited');

  const second = stub('120');
  const r2 = await quiet(() => runFeeds(ctx, { fetchImpl: second, catalogue: [], now: T0 + 119000 }));
  assert.deepEqual(second.calls.filter(u => u.includes('greenhouse')), [], 'no request while paused');
  assert.equal(r2.employers[0].status, 'skipped-blocked');
  assert.equal(r2.employers[0].until, new Date(T0 + 120000).toISOString());
  assert.ok(r2.employers[1].counts, 'the other type is still fetched');
  assert.equal(second.calls.filter(u => u.includes('lever')).length, 1);

  const third = stub('120');
  await quiet(() => runFeeds(ctx, { fetchImpl: third, catalogue: [], now: T0 + 121000 }));
  assert.equal(third.calls.filter(u => u.includes('greenhouse')).length, 1, 'asked again after the pause');
});

test('a 429 without retry-after pauses the type for the base cooldown (15 min)', async t => {
  const ctx = makeCtx(t, employers);
  await quiet(() => runFeeds(ctx, { fetchImpl: stub(undefined), catalogue: [], now: T0 }));
  const again = stub(undefined);
  const r = await quiet(() => runFeeds(ctx, { fetchImpl: again, catalogue: [], now: T0 + 14 * 60000 }));
  assert.equal(r.employers[0].status, 'skipped-blocked');
  assert.equal(again.calls.filter(u => u.includes('greenhouse')).length, 0);
  const later = stub(undefined);
  await quiet(() => runFeeds(ctx, { fetchImpl: later, catalogue: [], now: T0 + 16 * 60000 }));
  assert.equal(later.calls.filter(u => u.includes('greenhouse')).length, 1);
});
