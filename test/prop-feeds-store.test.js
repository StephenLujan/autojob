'use strict';
// Properties 23, 31 and 32 of employer-ats-feeds: what runFeeds stores for new Feed_Jobs.
// Hand-rolled randomized loops, no dependencies. Every test replaces globalThis.fetch with a thrower
// and passes a stub fetchImpl, so an unstubbed request fails the test.
// Validates: Requirements 6.1, 6.2, 7.1, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2, 8.3, 8.4, 9.1, 9.2, 9.5
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../scripts/lib/jobstore');
const PostingText = require('../scripts/lib/postingtext');
const Boards = require('../scripts/lib/boards');
const { runFeeds } = require('../scripts/fetch_feeds');

const ITER = 120;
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

const STREETS = ['Maple', 'Cedar', 'Oak', 'Harbor', 'Liberty', 'Calvert', 'Charles', 'Pratt'];
const KINDS = ['Street', 'Avenue', 'Road', 'Boulevard'];
const CITIES = ['Baltimore', 'Towson', 'Columbia', 'Annapolis'];
const FILLER = ['We build useful things.', 'Join a friendly team.', 'Benefits include dental and vision.', 'Apply today.'];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feeds-store-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  return { dir, paths: { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') } };
}
const ctxFor = (paths, employers) => ({
  id: 'tester', paths,
  profile: { search: { titles: ['Analyst'], locations: ['Baltimore, MD', 'Towson, MD', 'Columbia, MD', 'Annapolis, MD'], employers } },
});
const leverEmployer = slug => ({ type: 'lever', slug, company: `Company ${slug}` });
const posting = (id, p) => ({
  id, text: p.title || 'Data Analyst', hostedUrl: `https://jobs.lever.co/x/${id}`, applyUrl: `https://jobs.lever.co/x/${id}/apply`,
  categories: { location: p.location }, descriptionPlain: p.description, workplaceType: 'on-site',
});
const stubFetch = byUrlPart => async url => {
  for (const [part, data] of Object.entries(byUrlPart)) {
    if (url.includes(part)) return { status: 200, ok: true, json: async () => data };
  }
  return { status: 404, ok: false, json: async () => ({}) };
};
async function withNoFetch(fn) {
  const real = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('unstubbed network request'); };
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const readJobs = paths => JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));

test('Property 23: street address in the description sets resolvedAddress; its absence sets only addressResolved:false', async () => {
  await withNoFetch(async () => {
    for (let i = 0; i < ITER; i++) {
      const g = mk(rng(2300 + i));
      const { dir, paths } = setup();
      try {
        const n = 1 + g.int(5);
        const expected = new Map();
        const postings = [];
        for (let k = 0; k < n; k++) {
          const city = g.pick(CITIES);
          const withAddr = g.bool();
          const addr = `${1 + g.int(9000)} ${g.pick(STREETS)} ${g.pick(KINDS)}, ${city}, MD 2${String(1000 + g.int(8999)).slice(0, 4)}`;
          const body = [g.pick(FILLER), withAddr ? `Office: ${addr}` : g.pick(FILLER), g.pick(FILLER)].join('\n');
          postings.push(posting(`p${k}`, { location: `${city}, MD`, description: body }));
          expected.set(`lever:p${k}`, withAddr ? addr : null);
        }
        const res = await runFeeds(ctxFor(paths, [leverEmployer('acme')]), { catalogue: [], fetchImpl: stubFetch({ '/acme': postings }) });
        assert.equal(res.ok, true);
        const jobs = readJobs(paths);
        assert.equal(jobs.length, n);
        for (const j of jobs) {
          const addr = expected.get(j.jobId);
          if (addr) {
            assert.equal(j.resolvedAddress, addr);
            assert.equal(j.addressResolved, true);
            assert.equal(j.addressSource, 'feed-description');
          } else {
            assert.equal(j.addressResolved, false);
            assert.equal('resolvedAddress' in j, false);
            assert.equal('addressSource' in j, false);
          }
          assert.equal('description' in j, false);
        }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  });
});

test('Property 31: posting text saved with source feed, save failures never drop a job, empty descriptions listed, tracked jobs untouched', async () => {
  const realSave = PostingText.save;
  try {
    await withNoFetch(async () => {
      for (let i = 0; i < ITER; i++) {
        const g = mk(rng(3100 + i));
        const { dir, paths } = setup();
        try {
          // Already-tracked jobs with their own saved text.
          const oldIds = [];
          const oldBoard = Boards.get('lever');
          const oldCards = Array.from({ length: g.int(3) }, (_, k) => ({ nativeId: `old${k}`, title: 'Old Analyst', company: 'Company acme', location: 'Baltimore, MD' }));
          S.addJobs(paths, oldBoard, oldCards, {});
          for (const c of oldCards) {
            const id = `lever:${c.nativeId}`;
            oldIds.push(id);
            PostingText.save(paths, S.loadJobs(paths), id, `original text ${c.nativeId}`, 'manual');
          }
          const oldBytes = new Map(oldIds.map(id => [id, fs.readFileSync(PostingText.textPath(paths, id))]));

          const n = 1 + g.int(6);
          const postings = oldCards.map(c => posting(c.nativeId, { location: 'Baltimore, MD', description: 'CHANGED upstream text' }));
          const kinds = new Map(); // jobId -> 'text' | 'empty' | 'fail'
          for (let k = 0; k < n; k++) {
            const kind = g.pick(['text', 'text', 'empty', 'fail']);
            const description = kind === 'empty' ? g.pick(['', '   \n ']) : `Role ${k}. ${g.pick(FILLER)} ${g.pick(FILLER)}`;
            postings.push(posting(`n${k}`, { location: 'Baltimore, MD', description }));
            kinds.set(`lever:n${k}`, { kind, description });
          }
          const failIds = new Set([...kinds].filter(([, v]) => v.kind === 'fail').map(([id]) => id));
          PostingText.save = (p, jobs, jobId, text, source) => {
            if (failIds.has(jobId)) throw new Error('disk full');
            return realSave(p, jobs, jobId, text, source);
          };
          const ctx = ctxFor(paths, [leverEmployer('acme'), leverEmployer('other')]);
          const otherPosting = posting('o1', { location: 'Towson, MD', description: 'Other employer text' });
          const res = await runFeeds(ctx, { catalogue: [], fetchImpl: stubFetch({ '/acme': postings, '/other': [otherPosting] }) });
          PostingText.save = realSave;

          const jobs = readJobs(paths);
          const byId = new Map(jobs.map(j => [j.jobId, j]));
          assert.ok(byId.has('lever:o1'), 'other employer still processed');
          const errIds = (res.textErrors || []).map(e => e.jobId);
          const noDesc = res.noDescription || [];
          for (const [id, { kind, description }] of kinds) {
            const job = byId.get(id);
            assert.ok(job, `${id} kept`);
            const got = PostingText.get(paths, jobs, id);
            if (kind === 'text') {
              assert.equal(got.text, description);
              assert.equal(job.postingText.source, 'feed');
              assert.ok(!noDesc.includes(id) && !errIds.includes(id));
            } else if (kind === 'empty') {
              assert.ok(noDesc.includes(id));
              assert.equal(got, null);
            } else {
              assert.ok(errIds.includes(id));
              assert.equal(got, null);
            }
          }
          assert.equal(byId.get('lever:o1').postingText.source, 'feed');
          for (const id of oldIds) {
            assert.deepEqual(fs.readFileSync(PostingText.textPath(paths, id)), oldBytes.get(id));
            assert.equal(byId.get(id).postingText.source, 'manual');
          }
          for (const j of jobs) assert.equal('screen' in j, false);
        } finally { PostingText.save = realSave; fs.rmSync(dir, { recursive: true, force: true }); }
      }
    });
  } finally { PostingText.save = realSave; }
});

test('Property 32: duplicates reported without status change; company/ats/afterApply stored as specified', async () => {
  await withNoFetch(async () => {
    for (let i = 0; i < ITER; i++) {
      const g = mk(rng(3200 + i));
      const { dir, paths } = setup();
      try {
        const n = 1 + g.int(5);
        const dupIdx = new Set();
        const twinStatus = new Map();
        const other = { id: 'indeed', jobUrl: id => `https://indeed.example/${id}` };
        const twins = [];
        const postings = [];
        for (let k = 0; k < n; k++) {
          const city = g.pick(CITIES);
          const title = `Analyst ${g.pick(['I', 'II', 'III'])} ${k}`;
          postings.push(posting(`n${k}`, { title, location: `${city}, MD`, description: `Desc ${k}` }));
          if (g.bool()) {
            dupIdx.add(k);
            twins.push({ nativeId: `t${k}`, title, company: 'Company acme', location: `${city}, MD` });
          }
        }
        S.addJobs(paths, other, twins, {});
        const jobs0 = S.loadJobs(paths);
        for (const j of jobs0) { j.status = g.pick(['new', 'shortlisted', 'applied', 'skipped']); twinStatus.set(j.jobId, j.status); }
        S.saveJobs(paths, jobs0);

        const res = await runFeeds(ctxFor(paths, [leverEmployer('acme')]), { catalogue: [], fetchImpl: stubFetch({ '/acme': postings }) });
        const jobs = readJobs(paths);
        const byId = new Map(jobs.map(j => [j.jobId, j]));
        const reported = new Map((res.possibleDuplicates || []).map(d => [d.jobId, d]));
        assert.equal(reported.size, dupIdx.size);
        for (let k = 0; k < n; k++) {
          const j = byId.get(`lever:n${k}`);
          assert.equal(j.company, 'Company acme');
          assert.deepEqual(j.ats, { type: 'Lever', url: `https://jobs.lever.co/x/n${k}/apply` });
          assert.equal('reqId' in j.ats, false);
          assert.equal(j.status, 'new');
          if (dupIdx.has(k)) {
            assert.equal(j.possibleDuplicateOf, `indeed:t${k}`);
            const d = reported.get(j.jobId);
            assert.equal(d.pair, `indeed:t${k}`);
            assert.equal(d.title, j.title);
            assert.equal(d.company, j.company);
            assert.equal(d.location, j.location);
          } else {
            assert.equal('possibleDuplicateOf' in j, false);
          }
        }
        for (const [id, st] of twinStatus) assert.equal(byId.get(id).status, st);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  });
  for (const id of ['greenhouse', 'lever', 'ashby']) assert.deepEqual(Boards.get(id).afterApply, []);
});
