const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runFeeds } = require('../scripts/fetch_feeds.js');
const S = require('../scripts/lib/jobstore');
const PostingText = require('../scripts/lib/postingtext');
const { fixture, stub, makeRes } = require('./fixtures/feeds/stubs');

// Any request that is not stubbed fails the test.
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = () => { throw new Error('unstubbed fetch'); }; });
test.after(() => { globalThis.fetch = realFetch; });

function makeCtx(employers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feeds-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  const profile = { search: {
    titles: ['Office Administrator', 'Operations Coordinator', 'Receptionist'],
    locations: ['Baltimore, MD', 'Towson, MD', 'Columbia, MD'],
    employers,
  } };
  return { id: 'tmp', profile, paths };
}
const feedStub = () => stub(async url => {
  if (url.includes('greenhouse')) return makeRes({ body: fixture('greenhouse.json') });
  if (url.includes('lever')) return makeRes({ body: fixture('lever.json') });
  throw new Error('unexpected url ' + url);
});
const EMPLOYERS = [
  { type: 'greenhouse', slug: 'acme', company: 'Acme' },
  { type: 'lever', slug: 'acme', company: 'Acme' },
];

test('runFeeds stores matched cards, posting text, duplicates, and is idempotent', async () => {
  const ctx = makeCtx(EMPLOYERS);
  S.addJobs(ctx.paths, { id: 'indeed', jobUrl: () => '' },
    [{ nativeId: 'x1', title: 'Office Administrator', company: 'Acme', location: 'Baltimore, MD', url: 'https://indeed.example/x1' }]);
  const f = feedStub();
  const r1 = await runFeeds(ctx, { fetchImpl: f, catalogue: [] });
  assert.equal(r1.ok, true);
  assert.equal(f.calls.length, 2);

  const jobs = S.loadJobs(ctx.paths);
  const ids = jobs.map(j => j.jobId).sort();
  assert.deepEqual(ids, ['greenhouse:4011', 'indeed:x1', 'lever:aaaa-1111', 'lever:dddd-4444']);
  for (const j of jobs) assert.equal('description' in j, false);
  assert.ok(jobs.filter(j => j.board !== 'indeed').every(j => j.status === 'new'));

  const gh = jobs.find(j => j.jobId === 'greenhouse:4011');
  assert.equal(gh.possibleDuplicateOf, 'indeed:x1');
  assert.equal(r1.possibleDuplicates.length, 1);
  assert.equal(r1.possibleDuplicates[0].jobId, 'greenhouse:4011');

  for (const id of ['greenhouse:4011', 'lever:aaaa-1111', 'lever:dddd-4444']) {
    const t = PostingText.get(ctx.paths, jobs, id);
    assert.ok(t && t.text.length > 0, id);
    assert.equal(jobs.find(j => j.jobId === id).postingText.source, 'feed');
  }

  const r2 = await runFeeds(ctx, { fetchImpl: feedStub(), catalogue: [] });
  assert.equal(r2.totals.added, 0);
  assert.equal(S.loadJobs(ctx.paths).length, jobs.length);
});

test('a duplicate employer entry sends one request', async () => {
  const ctx = makeCtx([EMPLOYERS[0], { ...EMPLOYERS[0], slug: 'ACME' }]);
  const f = feedStub();
  const r = await runFeeds(ctx, { fetchImpl: f, catalogue: [] });
  assert.equal(f.calls.length, 1);
  assert.ok(r.problems.some(p => /duplicates/.test(p)));
});

test('a stubbed 404 gives ok:false and writes nothing', async () => {
  const ctx = makeCtx([EMPLOYERS[0]]);
  const f = stub(async () => makeRes({ status: 404 }));
  const r = await runFeeds(ctx, { fetchImpl: f, catalogue: [] });
  assert.equal(r.ok, false);
  assert.equal(r.employers[0].error.code, 'not-found');
  assert.equal(f.calls.length, 1);
  assert.equal(S.loadJobs(ctx.paths).length, 0);
});
