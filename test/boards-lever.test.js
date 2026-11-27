const test = require('node:test');
const assert = require('node:assert/strict');
const board = require('../scripts/boards/lever.js');
const { fixture, respond, throwing, neverResolves } = require('./fixtures/feeds/stubs.js');

const Q = { slug: 'acme', company: 'Acme Corp', timeoutMs: 5000 };
const run = (fetchImpl, extra = {}) => board.fetch({ ...Q, ...extra, fetchImpl });
const rejectsWith = async (p, code) => {
  const e = await p.then(() => null, err => err);
  assert.ok(e, 'expected a rejection');
  assert.equal(e.code, code);
  assert.equal(e.type, 'lever');
  assert.equal(e.slug, 'acme');
  assert.equal(e.company, 'Acme Corp');
  return e;
};

test('lever is a feed board', () => {
  assert.equal(board.kind, 'feed');
  assert.equal(board.id, 'lever');
});

test('lever: maps cards and builds a plain-text description from description, lists and additional', async () => {
  const cards = await run(respond({ body: fixture('lever.json') }));
  assert.equal(cards.length, 4);
  const a = cards[0];
  assert.equal(a.nativeId, 'aaaa-1111');
  assert.equal(a.title, 'Operations Coordinator');
  assert.equal(a.company, 'Acme Corp');
  assert.equal(a.location, 'Towson, MD');
  assert.equal(a.url, 'https://jobs.lever.co/acme/aaaa-1111');
  assert.equal(a.description, 'Coordinate operations.\n\nRequirements\nOrganized\nFriendly & calm\n\nEqual opportunity employer.');
  assert.ok(!/[<>]|&amp;/.test(a.description));
});

test('lever: structured workplaceType wins; unspecified/missing falls back to location hint', async () => {
  const [hy, onsiteRemoteLoc, unspec, missing] = await run(respond({ body: fixture('lever.json') }));
  assert.equal(hy.workplace, 'hybrid');
  assert.equal(hy.workplaceHint, undefined);
  assert.equal(onsiteRemoteLoc.workplace, 'onsite');
  assert.equal(onsiteRemoteLoc.workplaceHint, undefined);
  assert.equal(unspec.workplace, undefined);
  assert.equal(unspec.workplaceHint, 'remote');
  assert.equal(missing.workplace, undefined);
  assert.equal(missing.workplaceHint, undefined);
});

test('lever: ats type, applyUrl with hostedUrl fallback, reqId absent', async () => {
  const cards = await run(respond({ body: fixture('lever.json') }));
  for (const c of cards) {
    assert.equal(c.ats.type, 'Lever');
    assert.ok(!('reqId' in c.ats));
  }
  assert.equal(cards[0].ats.url, 'https://jobs.lever.co/acme/aaaa-1111/apply');
  assert.equal(cards[1].ats.url, 'https://jobs.lever.co/acme/bbbb-2222');
});

test('lever: 404 is not-found', async () => {
  await rejectsWith(run(respond({ status: 404 })), 'not-found');
});

test('lever: 429 is rate-limited and carries Retry-After', async () => {
  const e = await rejectsWith(run(respond({ status: 429, headers: { 'Retry-After': '30' } })), 'rate-limited');
  assert.equal(e.retryAfter, '30');
  const e2 = await rejectsWith(run(respond({ status: 429 })), 'rate-limited');
  assert.equal(e2.retryAfter, undefined);
});

test('lever: other non-2xx is http-error with status', async () => {
  const e = await rejectsWith(run(respond({ status: 503 })), 'http-error');
  assert.equal(e.status, 503);
});

test('lever: a throwing fetch is network', async () => {
  await rejectsWith(run(throwing()), 'network');
});

test('lever: a fetch that never resolves is timeout', async () => {
  const t0 = Date.now();
  await rejectsWith(run(neverResolves(), { timeoutMs: 50 }), 'timeout');
  assert.ok(Date.now() - t0 < 2000);
});

test('lever: invalid JSON is invalid-response', async () => {
  await rejectsWith(run(respond({ jsonThrows: true })), 'invalid-response');
});

test('lever: a missing posting list is invalid-response', async () => {
  for (const body of [{}, { postings: [] }, null]) await rejectsWith(run(respond({ body })), 'invalid-response');
});

test('lever: a mapping failure is invalid-response', async () => {
  await rejectsWith(run(respond({ body: [null] })), 'invalid-response');
});

test('lever: exactly one request per fetch, success or failure', async () => {
  const ok = respond({ body: fixture('lever.json') });
  await run(ok);
  assert.equal(ok.calls.length, 1);
  assert.match(ok.calls[0].url, /acme/);
  for (const bad of [respond({ status: 404 }), respond({ status: 429 }), respond({ status: 500 }), throwing(), respond({ jsonThrows: true })]) {
    await run(bad).catch(() => {});
    assert.equal(bad.calls.length, 1);
  }
});
