const test = require('node:test');
const assert = require('node:assert/strict');
const board = require('../scripts/boards/ashby.js');
const { fixture, respond, throwing, neverResolves } = require('./fixtures/feeds/stubs.js');

const Q = { slug: 'acme', company: 'Acme Corp', timeoutMs: 5000 };
const run = (fetchImpl, extra = {}) => board.fetch({ ...Q, ...extra, fetchImpl });
const rejectsWith = async (p, code) => {
  const e = await p.then(() => null, err => err);
  assert.ok(e, 'expected a rejection');
  assert.equal(e.code, code);
  assert.equal(e.type, 'ashby');
  assert.equal(e.slug, 'acme');
  assert.equal(e.company, 'Acme Corp');
  return e;
};

test('ashby is a feed board', () => {
  assert.equal(board.kind, 'feed');
  assert.equal(board.id, 'ashby');
});

test('ashby: maps cards; descriptionPlain preferred, descriptionHtml converted as fallback', async () => {
  const cards = await run(respond({ body: fixture('ashby.json') }));
  assert.equal(cards.length, 4);
  const [a, b] = cards;
  assert.equal(a.nativeId, '11111111-aaaa');
  assert.equal(a.title, 'Administrative Assistant');
  assert.equal(a.company, 'Acme Corp');
  assert.equal(a.location, 'Baltimore, MD');
  assert.equal(a.url, 'https://jobs.ashbyhq.com/acme/11111111-aaaa');
  assert.equal(a.description, 'Keep things running.');
  assert.equal(b.description, 'Build & grow community.\nSecond para');
});

test('ashby: structured workplaceType wins; missing falls back to location hint', async () => {
  const [onsite, remote, hybrid, none] = await run(respond({ body: fixture('ashby.json') }));
  assert.equal(onsite.workplace, 'onsite');
  assert.equal(remote.workplace, 'remote');
  assert.equal(hybrid.workplace, 'hybrid');
  for (const c of [onsite, remote, hybrid]) assert.equal(c.workplaceHint, undefined);
  assert.equal(none.workplace, undefined);
  assert.equal(none.workplaceHint, 'remote');
});

test('ashby: ats type, applyUrl with jobUrl fallback, reqId absent', async () => {
  const cards = await run(respond({ body: fixture('ashby.json') }));
  for (const c of cards) {
    assert.equal(c.ats.type, 'Ashby');
    assert.ok(!('reqId' in c.ats));
  }
  assert.equal(cards[0].ats.url, 'https://jobs.ashbyhq.com/acme/11111111-aaaa/application');
  assert.equal(cards[1].ats.url, 'https://jobs.ashbyhq.com/acme/22222222-bbbb');
});

test('ashby: 404 is not-found', async () => {
  await rejectsWith(run(respond({ status: 404 })), 'not-found');
});

test('ashby: 429 is rate-limited and carries Retry-After', async () => {
  const e = await rejectsWith(run(respond({ status: 429, headers: { 'Retry-After': '30' } })), 'rate-limited');
  assert.equal(e.retryAfter, '30');
  const e2 = await rejectsWith(run(respond({ status: 429 })), 'rate-limited');
  assert.equal(e2.retryAfter, undefined);
});

test('ashby: other non-2xx is http-error with status', async () => {
  const e = await rejectsWith(run(respond({ status: 503 })), 'http-error');
  assert.equal(e.status, 503);
});

test('ashby: a throwing fetch is network', async () => {
  await rejectsWith(run(throwing()), 'network');
});

test('ashby: a fetch that never resolves is timeout', async () => {
  const t0 = Date.now();
  await rejectsWith(run(neverResolves(), { timeoutMs: 50 }), 'timeout');
  assert.ok(Date.now() - t0 < 2000);
});

test('ashby: invalid JSON is invalid-response', async () => {
  await rejectsWith(run(respond({ jsonThrows: true })), 'invalid-response');
});

test('ashby: a missing posting list is invalid-response', async () => {
  for (const body of [{}, { jobs: "x" }, null]) await rejectsWith(run(respond({ body })), 'invalid-response');
});

test('ashby: a mapping failure is invalid-response', async () => {
  await rejectsWith(run(respond({ body: { jobs: [null] } })), 'invalid-response');
});

test('ashby: exactly one request per fetch, success or failure', async () => {
  const ok = respond({ body: fixture('ashby.json') });
  await run(ok);
  assert.equal(ok.calls.length, 1);
  assert.match(ok.calls[0].url, /acme/);
  for (const bad of [respond({ status: 404 }), respond({ status: 429 }), respond({ status: 500 }), throwing(), respond({ jsonThrows: true })]) {
    await run(bad).catch(() => {});
    assert.equal(bad.calls.length, 1);
  }
});
