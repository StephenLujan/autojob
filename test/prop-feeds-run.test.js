// Properties 8-14, 19, 22, 33, 34 of employer-ats-feeds (runFeeds), plus the duplicate
// type+slug assertion Property 15 left for runFeeds.
// Hand-rolled randomized loops, no dependencies; temp applicant dirs; stub fetchImpl;
// globalThis.fetch replaced with a thrower so any unstubbed request fails the test.
// Validates: Requirements 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.15, 3.7, 3.14,
//   5.8, 5.10, 5.11, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 11.11
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Boards = require('../scripts/lib/boards');
const { runFeeds, FETCH_TIMEOUT_MS } = require('../scripts/fetch_feeds');

const ITER = 100;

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
const mk = r => ({
  int: n => Math.floor(r() * n),
  bool: () => r() < 0.5,
  pick: arr => arr[Math.floor(r() * arr.length)],
});

const TYPES = ['greenhouse', 'lever', 'ashby'];
const MARKET = 'Baltimore, MD';
const OTHER = ['Denver, CO', 'Austin, TX', 'Boise, ID'];
const GOOD_TITLES = ['Software Engineer', 'Senior Engineer', 'Data Engineer'];
const BAD_TITLES = ['Account Executive', 'Office Manager', 'Chef'];

// ---- harness -------------------------------------------------------------------------------
const realFetch = globalThis.fetch;
const realErr = console.error;
test.before(() => { globalThis.fetch = () => { throw new Error('unstubbed network request'); }; });
test.after(() => { globalThis.fetch = realFetch; console.error = realErr; });

const tmpDirs = [];
function makeCtx(search, id = 'tester') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedsrun-'));
  tmpDirs.push(dir);
  const jobsDir = path.join(dir, 'jobs');
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  return { id, paths, profile: { search: { titles: ['engineer'], locations: [MARKET], ...search } } };
}
test.after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

const loadJobs = ctx => (fs.existsSync(ctx.paths.jobs) ? JSON.parse(fs.readFileSync(ctx.paths.jobs, 'utf8')) : []);
const quiet = async fn => { console.error = () => {}; try { return await fn(); } finally { console.error = realErr; } };

let nextId = 1;
const WP_LEVER = { remote: 'remote', hybrid: 'hybrid', onsite: 'on-site' };
const WP_ASHBY = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'OnSite' };

function body(type, jobs) {
  if (type === 'greenhouse') {
    return { jobs: jobs.map(j => ({ id: j.id, title: j.title, location: { name: j.loc }, absolute_url: `https://gh.example/${j.id}`, content: j.desc || '' })) };
  }
  if (type === 'lever') {
    return jobs.map(j => ({ id: String(j.id), text: j.title, categories: { location: j.loc }, hostedUrl: `https://lv.example/${j.id}`,
      descriptionPlain: j.desc || '', workplaceType: j.wp ? WP_LEVER[j.wp] : 'unspecified' }));
  }
  return { jobs: jobs.map(j => ({ id: String(j.id), title: j.title, location: j.loc, jobUrl: `https://ab.example/${j.id}`,
    descriptionPlain: j.desc || '', workplaceType: j.wp ? WP_ASHBY[j.wp] : undefined })) };
}
function typeOfUrl(url) {
  if (url.includes('greenhouse')) return 'greenhouse';
  if (url.includes('lever')) return 'lever';
  return 'ashby';
}
function slugOfUrl(url) {
  const m = url.match(/\/boards\/([^/]+)\/jobs|\/postings\/([^/?]+)|\/job-board\/([^/?]+)/);
  return decodeURIComponent(m[1] || m[2] || m[3]);
}
const res = (status, data, headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: k => headers[String(k).toLowerCase()] ?? null },
  json: async () => { if (data === undefined) throw new SyntaxError('bad json'); return data; },
});

/** behaviors: Map "type:slug" -> { jobs } | { status, headers? } | { throw } | { abort } | { badJson } */
function stub(behaviors) {
  const calls = [];
  const fn = async url => {
    const type = typeOfUrl(url), slug = slugOfUrl(url);
    calls.push({ type, slug, url });
    const b = behaviors.get(`${type}:${slug}`);
    if (!b) throw new Error(`no behavior for ${type}:${slug}`);
    if (b.throw) throw new Error(b.throw);
    if (b.abort) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (b.badJson) return res(200, undefined);
    if (b.status) return res(b.status, {}, b.headers);
    return res(200, body(type, b.jobs));
  };
  fn.calls = calls;
  return fn;
}

/** Random successful feed for one employer; every job id is globally unique per type. */
function randomJobs(g, type) {
  const n = g.int(7);
  const jobs = [];
  for (let k = 0; k < n; k++) {
    const goodTitle = g.bool(), inMarket = g.bool();
    jobs.push({
      id: `j${nextId++}`, type,
      title: g.pick(goodTitle ? GOOD_TITLES : BAD_TITLES),
      loc: inMarket ? MARKET : g.pick(OTHER),
      desc: g.bool() ? `Duties ${k}. Work at 100 Main Street, Baltimore, MD 21201.` : (g.bool() ? 'Plain description' : ''),
      expected: goodTitle && inMarket,
    });
  }
  return jobs;
}
function randomEmployers(g, count, withJobs = true) {
  const employers = [], behaviors = new Map();
  for (let i = 0; i < count; i++) {
    const type = g.pick(TYPES), slug = `slug${i}x${g.int(1000)}`;
    employers.push({ type, slug, company: `Company ${i}` });
    if (withJobs) behaviors.set(`${type}:${slug}`, { jobs: randomJobs(g, type) });
  }
  return { employers, behaviors };
}

// ---- Property 8 ----------------------------------------------------------------------------
test('Property 8: employers processed in profile order, one fetch call each with timeoutMs', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(8000 + i));
    const { employers, behaviors } = randomEmployers(g, 1 + g.int(6));
    const ctx = makeCtx({ employers });
    const impl = stub(behaviors);

    const queries = [];
    const originals = TYPES.map(t => [Boards.get(t), Boards.get(t).fetch]);
    for (const [b, orig] of originals) b.fetch = function (q) { queries.push({ type: b.id, ...q }); return orig.call(this, q); };
    let result;
    try { result = await runFeeds(ctx, { fetchImpl: impl, catalogue: [] }); }
    finally { for (const [b, orig] of originals) b.fetch = orig; }

    assert.deepStrictEqual(queries.map(q => `${q.type}:${q.slug}`), employers.map(e => `${e.type}:${e.slug}`));
    assert.deepStrictEqual(impl.calls.map(c => `${c.type}:${c.slug}`), employers.map(e => `${e.type}:${e.slug}`));
    for (const q of queries) {
      assert.strictEqual(q.timeoutMs, FETCH_TIMEOUT_MS);
      assert.strictEqual(q.fetchImpl, impl);
    }
    assert.deepStrictEqual(result.employers.map(r => `${r.type}:${r.slug}`), employers.map(e => `${e.type}:${e.slug}`));
    for (const r of result.employers) assert.ok(r.counts, 'per-employer counts reported');
  }
});

// ---- Properties 9, 10, 11, 12 ----------------------------------------------------------------
test('Properties 9/10/12: only Market_Match cards stored with foundVia, no description field, consistent counts', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(9000 + i));
    const { employers, behaviors } = randomEmployers(g, 1 + g.int(4));
    const ctx = makeCtx({ employers });
    const result = await runFeeds(ctx, { fetchImpl: stub(behaviors), catalogue: [] });
    assert.strictEqual(result.ok, true);

    const jobs = loadJobs(ctx);
    const expectedIds = [];
    for (const e of employers) for (const j of behaviors.get(`${e.type}:${e.slug}`).jobs) if (j.expected) expectedIds.push(`${e.type}:${j.id}`);
    assert.deepStrictEqual(jobs.map(j => j.jobId).sort(), expectedIds.sort());                  // P9
    for (const j of jobs) {
      const owner = employers.find(e => behaviors.get(`${e.type}:${e.slug}`).jobs.some(x => `${e.type}:${x.id}` === j.jobId));
      assert.strictEqual(j.foundVia, `feed:${owner.type}:${owner.slug}`);
      assert.ok(!('description' in j), 'P10: no description field');
      assert.strictEqual(j.status, 'new');
    }
    // P12: counts
    let sums = { fetched: 0, matched: 0, added: 0, alreadyTracked: 0 };
    result.employers.forEach((r, k) => {
      const feed = behaviors.get(`${r.type}:${r.slug}`).jobs;
      assert.strictEqual(r.counts.fetched, feed.length);
      assert.strictEqual(r.counts.matched, feed.filter(j => j.expected).length);
      assert.ok(r.counts.matched <= r.counts.fetched);
      assert.strictEqual(r.counts.added + r.counts.alreadyTracked, r.counts.matched);
      for (const key of Object.keys(sums)) sums[key] += r.counts[key];
    });
    assert.deepStrictEqual(result.totals, sums);
    assert.strictEqual(jobs.length, result.totals.added);
  }
});

test('Property 11: new jobs start as new; previously tracked nativeIds are never altered; rerun adds nothing', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(11000 + i));
    const { employers, behaviors } = randomEmployers(g, 1 + g.int(3));
    const ctx = makeCtx({ employers });
    // Pre-track a random subset of the matching jobs with distinctive records.
    const pre = [];
    for (const e of employers) {
      for (const j of behaviors.get(`${e.type}:${e.slug}`).jobs) {
        if (j.expected && g.bool()) {
          pre.push({ jobId: `${e.type}:${j.id}`, board: e.type, nativeId: j.id, title: 'OLD TITLE', company: 'Old Co', location: 'Old City',
            salary: '', url: 'https://old.example', status: g.pick(['applied', 'skipped', 'shortlisted']), statusNote: `note${g.int(99)}`, dupKey: `old|${j.id}|x` });
        }
      }
    }
    fs.mkdirSync(ctx.paths.jobsDir, { recursive: true });
    fs.writeFileSync(ctx.paths.jobs, JSON.stringify(pre));
    const snapshot = JSON.parse(JSON.stringify(pre));

    const result = await runFeeds(ctx, { fetchImpl: stub(behaviors), catalogue: [] });
    const jobs = loadJobs(ctx);
    for (const p of snapshot) assert.deepStrictEqual(jobs.find(j => j.jobId === p.jobId), p);
    const preIds = new Set(snapshot.map(p => p.jobId));
    for (const j of jobs.filter(x => !preIds.has(x.jobId))) assert.strictEqual(j.status, 'new');
    assert.strictEqual(result.totals.alreadyTracked, snapshot.length);

    const again = await runFeeds(ctx, { fetchImpl: stub(behaviors), catalogue: [] });
    assert.strictEqual(again.totals.added, 0);
    assert.strictEqual(loadJobs(ctx).length, jobs.length);
  }
});

// ---- Property 13 ---------------------------------------------------------------------------
test('Property 13: missing or empty required profile fields block all requests and writes', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(13000 + i));
    const { employers, behaviors } = randomEmployers(g, 1 + g.int(3));
    const variant = g.int(5);
    const search = { employers };
    if (variant === 0) delete search.employers;
    if (variant === 1) search.employers = [];
    if (variant === 2) search.titles = [];
    if (variant === 3) search.titles = undefined;
    if (variant === 4) { search.employers = 'nope'; }
    const ctx = makeCtx(search);
    if (variant === 3) delete ctx.profile.search.titles;
    const impl = stub(behaviors);
    const result = await runFeeds(ctx, { fetchImpl: impl, catalogue: [] });
    assert.strictEqual(result.ok, false);
    assert.ok(typeof result.error === 'string' && result.error.length > 0);
    assert.strictEqual(impl.calls.length, 0);
    assert.ok(!fs.existsSync(ctx.paths.jobsDir), 'nothing written');
  }
});

// ---- Property 14 ---------------------------------------------------------------------------
test('Property 14: ok reflects Feed_Errors only, empty-feed never affects it, every employer attempted', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(14000 + i));
    const count = 1 + g.int(6);
    const employers = [], behaviors = new Map();
    let errors = 0;
    for (let k = 0; k < count; k++) {
      const type = g.pick(TYPES), slug = `s${k}x${g.int(1000)}`;
      employers.push({ type, slug, company: `Co ${k}` });
      const kind = g.int(4);
      if (kind === 0) behaviors.set(`${type}:${slug}`, { jobs: randomJobs(g, type) });
      else if (kind === 1) behaviors.set(`${type}:${slug}`, { jobs: [] });
      else {
        errors++;
        behaviors.set(`${type}:${slug}`, g.pick([{ status: 404 }, { status: 500 }, { throw: 'down' }, { badJson: true }, { abort: true }]));
      }
    }
    const ctx = makeCtx({ employers });
    const impl = stub(behaviors);
    const result = await runFeeds(ctx, { fetchImpl: impl, catalogue: [] });
    assert.strictEqual(result.ok, errors === 0);
    assert.strictEqual(impl.calls.length, count, 'every employer attempted');
    assert.strictEqual(result.employers.length, count);
    assert.strictEqual(result.employers.filter(r => r.error).length, errors);
    for (const r of result.employers) {
      const feed = behaviors.get(`${r.type}:${r.slug}`);
      if (feed.jobs && feed.jobs.length === 0) {
        assert.ok(!r.error);
        assert.ok(r.warnings.some(w => w.kind === 'empty-feed' && w.type === r.type && w.slug === r.slug));
      }
    }
  }
});

// ---- Property 19 (+ duplicate type+slug left by Property 15) ---------------------------------
test('Property 19: an invalid employer is skipped; every other valid employer still runs', async () => {
  const BAD = [
    e => ({ ...e, type: 'workday' }),
    e => ({ ...e, slug: 'bad slug!' }),
    e => ({ type: e.type, slug: e.slug }),            // missing company
    e => ({ ...e, bogusKey: 1 }),
    e => ({ ...e, allInMarket: 'yes' }),
    e => ({ ref: 'Not In Catalogue' }),
  ];
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(19000 + i));
    const { employers, behaviors } = randomEmployers(g, 2 + g.int(5));
    const bad = new Set();
    const list = employers.map((e, k) => { if (g.bool()) { bad.add(k); return g.pick(BAD)(e); } return e; });
    const ctx = makeCtx({ employers: list });
    const impl = stub(behaviors);
    const result = await quiet(() => runFeeds(ctx, { fetchImpl: impl, catalogue: [] }));
    assert.deepStrictEqual(impl.calls.map(c => `${c.type}:${c.slug}`), employers.filter((_, k) => !bad.has(k)).map(e => `${e.type}:${e.slug}`));
    assert.strictEqual(result.employers.length, employers.length);
    result.employers.forEach((r, k) => {
      if (bad.has(k)) { assert.strictEqual(r.skipped, 'invalid'); assert.ok(r.problems.length > 0); }
      else assert.ok(r.counts);
    });
    if (bad.size) assert.ok(result.problems.length >= 1);
    assert.strictEqual(result.ok, true);
  }
});

test('duplicate type+slug (any case) sends one request, skips the repeat, and cites both indexes', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(15000 + i));
    const type = g.pick(TYPES), slug = `dup${g.int(100)}`;
    const other = { type: g.pick(TYPES), slug: 'other', company: 'Other' };
    const behaviors = new Map([[`${type}:${slug}`, { jobs: randomJobs(g, type) }], [`${other.type}:other`, { jobs: randomJobs(g, other.type) }]]);
    if (other.type === type && slug === 'other') continue;
    const first = { type, slug, company: 'First' };
    const repeat = { type: type.toUpperCase() === type ? type : type, slug: g.bool() ? slug : slug.toUpperCase(), company: 'Repeat' };
    // Case-insensitive match: build the repeat with a differently cased type only when the validator allows it.
    const employers = [first, other, repeat];
    const ctx = makeCtx({ employers });
    const impl = stub(new Map([...behaviors, [`${type}:${repeat.slug}`, behaviors.get(`${type}:${slug}`)]]));
    const result = await quiet(() => runFeeds(ctx, { fetchImpl: impl, catalogue: [] }));
    assert.strictEqual(impl.calls.filter(c => c.type === type && c.slug.toLowerCase() === slug.toLowerCase()).length, 1);
    assert.ok(result.problems.some(p => p.includes('search.employers[2]') && p.includes('search.employers[0]')), result.problems.join('|'));
    assert.strictEqual(result.employers[2].skipped, 'invalid');
    assert.ok(result.employers[0].counts);
  }
});

// ---- Property 22 ---------------------------------------------------------------------------
test('Property 22: location override replaces card locations before matching/storage; workplace kept; radiusMiles ignored', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(22000 + i));
    const type = g.pick(['lever', 'ashby']);
    const jobs = [];
    for (let k = 0; k < 1 + g.int(5); k++) {
      jobs.push({ id: `p${nextId++}`, title: g.pick(GOOD_TITLES), loc: g.pick(OTHER), wp: g.pick(['hybrid', 'onsite']), desc: 'x' });
    }
    const behaviors = new Map([[`${type}:acme`, { jobs }]]);
    const withOverride = makeCtx({ employers: [{ type, slug: 'acme', company: 'Acme', location: MARKET }] });
    const r1 = await runFeeds(withOverride, { fetchImpl: stub(behaviors), catalogue: [] });
    const stored = loadJobs(withOverride);
    assert.strictEqual(r1.totals.matched, jobs.length);
    assert.strictEqual(stored.length, jobs.length);
    for (const s of stored) {
      assert.strictEqual(s.location, MARKET);
      const src = jobs.find(j => `${type}:${j.id}` === s.jobId);
      assert.strictEqual(s.workplace, src.wp);
    }
    // Without the override the out-of-market cards are all dropped.
    const noOverride = makeCtx({ employers: [{ type, slug: 'acme', company: 'Acme' }] });
    const r2 = await runFeeds(noOverride, { fetchImpl: stub(behaviors), catalogue: [] });
    assert.strictEqual(r2.totals.matched, 0);
    // radiusMiles never changes the outcome.
    const radius = makeCtx({ radiusMiles: g.int(500), employers: [{ type, slug: 'acme', company: 'Acme', location: MARKET }] });
    const r3 = await runFeeds(radius, { fetchImpl: stub(behaviors), catalogue: [] });
    assert.deepStrictEqual(r3.totals, r1.totals);
    assert.deepStrictEqual(loadJobs(radius).map(j => j.jobId), stored.map(j => j.jobId));
  }
});

// ---- Property 33 ---------------------------------------------------------------------------
test('Property 33: each HTTP failure maps to its Feed_Error code; a rate limit halts only that type', async () => {
  const MODES = [
    { b: { status: 404 }, code: 'not-found' },
    { b: { status: 429, headers: { 'retry-after': '120' } }, code: 'rate-limited', retryAfter: '120' },
    { b: { status: 500 }, code: 'http-error', status: 500 },
    { b: { status: 503 }, code: 'http-error', status: 503 },
    { b: { throw: 'connection refused' }, code: 'network' },
    { b: { abort: true }, code: 'timeout' },
    { b: { badJson: true }, code: 'invalid-response' },
  ];
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(33000 + i));
    const type = g.pick(TYPES);
    const mode = g.pick(MODES);
    const ctx = makeCtx({ employers: [{ type, slug: 'bad', company: 'Bad Co' }] });
    const result = await runFeeds(ctx, { fetchImpl: stub(new Map([[`${type}:bad`, mode.b]])), catalogue: [] });
    assert.strictEqual(result.ok, false);
    const err = result.employers[0].error;
    assert.strictEqual(err.code, mode.code);
    if (mode.status) assert.strictEqual(err.status, mode.status);
    if (mode.retryAfter) assert.strictEqual(err.retryAfter, mode.retryAfter);
    if (mode.code !== 'http-error') assert.ok(err.status === undefined || typeof err.status === 'number'); // status required only for http-error
    if (['network', 'timeout', 'invalid-response'].includes(mode.code)) assert.strictEqual(err.status, undefined);
    if (!mode.retryAfter) assert.strictEqual(err.retryAfter, undefined);
  }
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(33500 + i));
    const [limited, ...others] = g.bool() ? TYPES : [...TYPES].reverse();
    const behaviors = new Map();
    const employers = [{ type: limited, slug: 'first', company: 'First' }];
    behaviors.set(`${limited}:first`, { status: 429 });
    const laterSame = 1 + g.int(3);
    for (let k = 0; k < laterSame; k++) { employers.push({ type: limited, slug: `later${k}`, company: `L${k}` }); behaviors.set(`${limited}:later${k}`, { jobs: randomJobs(g, limited) }); }
    employers.push({ type: others[0], slug: 'fine', company: 'Fine' });
    behaviors.set(`${others[0]}:fine`, { jobs: randomJobs(g, others[0]) });
    const ctx = makeCtx({ employers });
    const impl = stub(behaviors);
    const result = await runFeeds(ctx, { fetchImpl: impl, catalogue: [] });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.employers[0].error.code, 'rate-limited');
    for (let k = 1; k <= laterSame; k++) assert.strictEqual(result.employers[k].status, 'skipped-after-rate-limit');
    assert.ok(result.employers[laterSame + 1].counts, 'other type still fetched');
    assert.deepStrictEqual(impl.calls.map(c => `${c.type}:${c.slug}`), [`${limited}:first`, `${others[0]}:fine`]);
  }
});

// ---- Property 34 ---------------------------------------------------------------------------
test('Property 34: errors identify the employer, leak no headers/env values, and write nothing', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(34000 + i));
    const secret = `sekret-${g.int(1e9)}-${g.int(1e9)}`;
    process.env.FEEDS_TEST_SECRET = secret;
    try {
      const count = 1 + g.int(4);
      const employers = [], behaviors = new Map();
      for (let k = 0; k < count; k++) {
        const type = g.pick(TYPES), slug = `f${k}x${g.int(1000)}`;
        employers.push({ type, slug, company: `Failing ${k}` });
        behaviors.set(`${type}:${slug}`, g.pick([
          { status: 404, headers: { 'x-api-key': secret, authorization: secret } },
          { status: 500, headers: { 'x-api-key': secret } },
          { status: 429, headers: { 'retry-after': '5', 'x-api-key': secret } },
          { throw: 'down' }, { abort: true }, { badJson: true },
        ]));
      }
      const ctx = makeCtx({ employers });
      const result = await runFeeds(ctx, { fetchImpl: stub(behaviors), catalogue: [] });
      assert.strictEqual(result.ok, false);
      const attempted = result.employers.filter(r => r.error);
      assert.ok(attempted.length >= 1);
      for (const r of attempted) {
        const e = employers.find(x => x.type === r.type && x.slug === r.slug);
        assert.ok(e && r.company === e.company, 'identifies the employer');
        assert.ok(r.error.code);
      }
      assert.ok(!JSON.stringify(result).includes(secret));
      assert.deepStrictEqual(loadJobs(ctx), []);
      assert.ok(!fs.existsSync(path.join(ctx.paths.jobsDir, 'text')), 'no posting text written');
    } finally { delete process.env.FEEDS_TEST_SECRET; }
  }
});
