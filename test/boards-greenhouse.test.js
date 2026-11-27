const test = require('node:test');
const assert = require('node:assert/strict');
const board = require('../scripts/boards/greenhouse.js');
const { fixture, respond, throwing, neverResolves } = require('./fixtures/feeds/stubs.js');

const Q = { slug: 'acme', company: 'Acme Corp', timeoutMs: 5000 };
const run = (fetchImpl, extra = {}) => board.fetch({ ...Q, ...extra, fetchImpl });
const rejectsWith = async (p, code) => {
  const e = await p.then(() => null, err => err);
  assert.ok(e, 'expected a rejection');
  assert.equal(e.code, code);
  assert.equal(e.type, 'greenhouse');
  assert.equal(e.slug, 'acme');
  assert.equal(e.company, 'Acme Corp');
  return e;
};

test('greenhouse is a feed board', () => {
  assert.equal(board.kind, 'feed');
  assert.equal(board.id, 'greenhouse');
});

test('greenhouse: maps cards, converts HTML-escaped content to plain text', async () => {
  const cards = await run(respond({ body: fixture('greenhouse.json') }));
  assert.equal(cards.length, 3);
  const [a, b, c] = cards;
  assert.equal(a.nativeId, '4011');
  assert.equal(a.title, 'Office Administrator');
  assert.equal(a.company, 'Acme Corp');
  assert.equal(a.location, 'Baltimore, MD');
  assert.equal(a.url, 'https://boards.greenhouse.io/acme/jobs/4011');
  assert.equal(a.description, 'Run the & office.\nGreet visitors\nOrder supplies');
  assert.ok(!/[<>]|&amp;|&lt;/.test(a.description));
  assert.equal(c.location, '');
  assert.equal(c.description, '');
  assert.equal(b.description, 'Help customers.');
});

test('greenhouse: workplaceHint only from location text, never workplace', async () => {
  const [a, b, c] = await run(respond({ body: fixture('greenhouse.json') }));
  assert.equal(b.workplaceHint, 'remote');
  for (const card of [a, b, c]) assert.equal(card.workplace, undefined);
  assert.equal(a.workplaceHint, undefined);
  assert.equal(c.workplaceHint, undefined);
});

test('greenhouse: ats type and url set, reqId absent', async () => {
  const cards = await run(respond({ body: fixture('greenhouse.json') }));
  for (const c of cards) {
    assert.equal(c.ats.type, 'Greenhouse');
    assert.equal(c.ats.url, c.url);
    assert.ok(!('reqId' in c.ats));
  }
});

test('greenhouse: 404 is not-found', async () => {
  await rejectsWith(run(respond({ status: 404 })), 'not-found');
});

test('greenhouse: 429 is rate-limited and carries Retry-After', async () => {
  const e = await rejectsWith(run(respond({ status: 429, headers: { 'Retry-After': '30' } })), 'rate-limited');
  assert.equal(e.retryAfter, '30');
  const e2 = await rejectsWith(run(respond({ status: 429 })), 'rate-limited');
  assert.equal(e2.retryAfter, undefined);
});

test('greenhouse: other non-2xx is http-error with status', async () => {
  const e = await rejectsWith(run(respond({ status: 503 })), 'http-error');
  assert.equal(e.status, 503);
});

test('greenhouse: a throwing fetch is network', async () => {
  await rejectsWith(run(throwing()), 'network');
});

test('greenhouse: a fetch that never resolves is timeout', async () => {
  const t0 = Date.now();
  await rejectsWith(run(neverResolves(), { timeoutMs: 50 }), 'timeout');
  assert.ok(Date.now() - t0 < 2000);
});

test('greenhouse: invalid JSON is invalid-response', async () => {
  await rejectsWith(run(respond({ jsonThrows: true })), 'invalid-response');
});

test('greenhouse: a missing posting list is invalid-response', async () => {
  for (const body of [{}, { jobs: {} }, null]) await rejectsWith(run(respond({ body })), 'invalid-response');
});

test('greenhouse: a mapping failure is invalid-response', async () => {
  await rejectsWith(run(respond({ body: { jobs: [null] } })), 'invalid-response');
});

test('greenhouse: exactly one request per fetch, success or failure', async () => {
  const ok = respond({ body: fixture('greenhouse.json') });
  await run(ok);
  assert.equal(ok.calls.length, 1);
  assert.match(ok.calls[0].url, /acme/);
  for (const bad of [respond({ status: 404 }), respond({ status: 429 }), respond({ status: 500 }), throwing(), respond({ jsonThrows: true })]) {
    await run(bad).catch(() => {});
    assert.equal(bad.calls.length, 1);
  }
});
