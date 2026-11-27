// Properties 1-3 of the employer-ats-feeds spec: board registry kinds.
// Hand-rolled randomized loops (>= 100 iterations); registries are built from in-memory modules.
const test = require('node:test');
const assert = require('node:assert/strict');
const Boards = require('../scripts/lib/boards');

const ITER = 150;
const ri = n => Math.floor(Math.random() * n);
const pick = a => a[ri(a.length)];
const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
const rstr = (n, chars = ALNUM) => Array.from({ length: n }, () => chars[ri(chars.length)]).join('');
const rid = () => rstr(1 + ri(10), 'abcdefghijklmnopqrstuvwxyz0123456789-');
const rhosts = () => Array.from({ length: 1 + ri(3) }, () => `${rstr(3 + ri(8), 'abcdefghijklmnopqrstuvwxyz')}.com`);

function feedMod(id, extra = {}) {
  return { kind: 'feed', id, name: `N ${id}`, hosts: rhosts(), fetch: async () => [], ...extra };
}
function browserMod(id, withKind, extra = {}) {
  const m = {
    id, name: `N ${id}`, hosts: rhosts(), accountUrl: 'https://x.example/a', jobUrl: () => 'u',
    extractCards: () => [], ...(ri(2) ? { searchUrl: () => 'https://x.example/s' } : { searchFormUrl: 'https://x.example/f' }),
    ...extra,
  };
  if (withKind) m.kind = 'browser';
  return m;
}

test('Property 1: feed module without browser fields is accepted with safe defaults', () => {
  for (let i = 0; i < ITER; i++) {
    const id = rid();
    const mod = feedMod(id);
    const reg = Boards.buildRegistry([{ file: `${id}.js`, mod }]);
    const b = reg.get(id);
    assert.ok(b);
    assert.equal(b.accountUrl, null);
    assert.equal(b.searchUrl, null);
    assert.equal(b.searchFormUrl, null);
    assert.equal(b.jobUrl(rstr(ri(20))), '');
    assert.equal(b.kind, 'feed');
  }
});

test('Property 2: incomplete module of either kind is rejected, naming file and every missing field', () => {
  const feedReq = ['id', 'name', 'hosts', 'fetch'];
  const browserReq = ['id', 'name', 'hosts', 'accountUrl', 'jobUrl', 'extractCards'];
  for (let i = 0; i < ITER; i++) {
    const isFeed = ri(2) === 0;
    const id = rid();
    const mod = isFeed ? feedMod(id) : browserMod(id, ri(2) === 0);
    const req = isFeed ? feedReq : browserReq;
    const missing = req.filter(() => ri(3) === 0);
    if (!missing.length) missing.push(pick(req));
    for (const k of missing) delete mod[k];
    const file = `${id}.js`;
    assert.throws(() => Boards.buildRegistry([{ file, mod }]), e => {
      assert.ok(e.message.includes(file), `message names file: ${e.message}`);
      for (const k of missing) assert.ok(e.message.includes(k), `message names ${k}: ${e.message}`);
      return true;
    });
  }
  // browser module with neither searchUrl nor searchFormUrl is rejected too
  for (let i = 0; i < ITER; i++) {
    const id = rid();
    const mod = browserMod(id, ri(2) === 0);
    delete mod.searchUrl; delete mod.searchFormUrl;
    assert.throws(() => Boards.buildRegistry([{ file: `${id}.js`, mod }]), /searchUrl/);
  }
});

test('Property 3: registries partition by kind; kind-less modules are browser boards', () => {
  for (let i = 0; i < ITER; i++) {
    const n = 1 + ri(8);
    const used = new Set();
    const entries = [];
    while (entries.length < n) {
      const id = rid();
      if (used.has(id)) continue;
      used.add(id);
      entries.push({ file: `${id}.js`, mod: ri(2) ? feedMod(id) : browserMod(id, ri(2) === 0) });
    }
    const reg = Boards.buildRegistry(entries);
    const all = [...reg.values()];
    assert.equal(all.length, n);
    for (const b of all) {
      const e = entries.find(x => x.mod.id === b.id);
      assert.equal(reg.get(b.id).id, b.id);
      assert.equal(b.kind === 'feed', e.mod.kind === 'feed');
      const inFeed = b.kind === 'feed';
      const inBrowser = (b.kind || 'browser') === 'browser';
      assert.equal(inFeed !== inBrowser, true, 'exactly one partition');
    }
  }
});

test('Property 3: enabledIds, get, getBrowser and forUrl behave per kind (real registry)', () => {
  const feeds = Boards.feedBoards();
  const browsers = Boards.browserBoards();
  assert.ok(feeds.length > 0);
  const listIds = Boards.list().map(b => b.id).sort();
  assert.deepEqual([...feeds, ...browsers].map(b => b.id).sort(), listIds);
  for (const b of feeds) assert.ok(!browsers.includes(b));
  const browserIds = browsers.map(b => b.id);
  const allIds = Boards.ids();
  for (let i = 0; i < ITER; i++) {
    // profile shapes: none, no search, no boards, empty, random subset incl. feed and unknown ids
    const boards = Array.from({ length: ri(6) }, () => ri(5) === 0 ? rid() : pick(allIds));
    const profile = pick([undefined, {}, { search: {} }, { search: { boards: [] } }, { search: { boards } }]);
    const enabled = Boards.enabledIds(profile);
    for (const id of enabled) assert.ok(browserIds.includes(id), `${id} is a browser id`);
    if (!profile || !profile.search || !profile.search.boards || !profile.search.boards.length) {
      assert.deepEqual(enabled, browserIds);
    }

    const id = pick(allIds);
    const b = Boards.get(id);
    assert.equal(b.id, id);
    if (b.kind === 'feed') {
      assert.throws(() => Boards.getBrowser(id), e => e.message.includes(id) && e.message.includes('scripts/fetch_feeds.js'));
    } else {
      assert.equal(Boards.getBrowser(id), b);
    }
  }
  for (let i = 0; i < ITER; i++) {
    const b = pick(feeds);
    const host = pick(b.hosts);
    const sub = ri(2) ? `${rstr(1 + ri(6), 'abcdefghijklmnopqrstuvwxyz')}.` : '';
    const url = `https://${sub}${host}/${rstr(ri(10))}?q=${rstr(3)}`;
    const found = Boards.forUrl(url);
    assert.ok(found, url);
    assert.ok(found.hosts.some(h => new URL(url).hostname === h || new URL(url).hostname.endsWith(`.${h}`)));
    if (!sub) assert.equal(found.id, b.id);
  }
});
