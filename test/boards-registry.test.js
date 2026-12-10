const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Boards = require('../scripts/lib/boards.js');

const feedMod = { id: 'acme-feed', name: 'Acme Feed', hosts: ['acme.example'], fetch: async () => [] };
const browserMod = {
  id: 'acme-web', name: 'Acme Web', hosts: ['web.example'], accountUrl: 'https://web.example/me',
  jobUrl: id => `https://web.example/j/${id}`, extractCards: () => [], searchUrl: () => 'https://web.example/s',
};

test('feed module with only id, name, hosts, fetch is accepted', () => {
  const map = Boards.buildRegistry([{ file: 'acme-feed.js', mod: { kind: 'feed', ...feedMod } }]);
  const b = map.get('acme-feed');
  assert.ok(b);
  assert.equal(b.kind, 'feed');
  assert.equal(b.accountUrl, null);
  assert.equal(b.jobUrl('x'), '');
  assert.equal(typeof b.fetch, 'function');
});

test('feed module without fetch is rejected naming the file', () => {
  const { fetch, ...noFetch } = feedMod;
  assert.throws(
    () => Boards.buildRegistry([{ file: 'acme-feed.js', mod: { kind: 'feed', ...noFetch } }]),
    /acme-feed\.js.*fetch/);
});

test('registry loads from in-memory entries and feed boards are usable via get/getBrowser', () => {
  // Real registry: feed boards remain reachable through get, but not through getBrowser.
  const feed = Boards.feedBoards()[0];
  assert.ok(feed, 'at least one real feed board');
  assert.equal(Boards.get(feed.id), feed);
  assert.throws(() => Boards.getBrowser(feed.id),
    new Error(`${feed.id} is a feed board; it is fetched with scripts/fetch_feeds.js, not the browser`));
  const browser = Boards.browserBoards()[0];
  assert.equal(Boards.getBrowser(browser.id), browser);
  const map = Boards.buildRegistry([
    { file: 'acme-web.js', mod: browserMod },
    { file: 'acme-feed.js', mod: { kind: 'feed', ...feedMod } },
  ]);
  assert.equal(map.size, 2);
});

test('enabledIds excludes feed ids with and without search.boards', () => {
  const feedIds = Boards.feedBoards().map(b => b.id);
  const browserIds = Boards.browserBoards().map(b => b.id);
  assert.ok(feedIds.length && browserIds.length);
  const without = Boards.enabledIds({ search: {} });
  assert.deepEqual(without, browserIds);
  assert.deepEqual(Boards.enabledIds(null), browserIds);
  const withBoards = Boards.enabledIds({ search: { boards: [browserIds[0], ...feedIds] } });
  assert.deepEqual(withBoards, [browserIds[0]]);
  for (const id of feedIds) assert.ok(!without.includes(id) && !withBoards.includes(id));
});

test('hidden practice board: left out of listings and the default, found by get, has, forUrl and an explicit search.boards', () => {
  const practice = Boards.get('practice');
  assert.equal(practice.hidden, true);
  assert.ok(Boards.has('practice'));
  assert.ok(!Boards.ids().includes('practice'));
  assert.ok(!Boards.list().some(b => b.id === 'practice'));
  assert.ok(!Boards.browserBoards().some(b => b.id === 'practice'));
  assert.ok(Boards.all().some(b => b.id === 'practice'));
  assert.ok(!Boards.enabledIds({ search: {} }).includes('practice'));
  assert.ok(!Boards.enabledIds(null).includes('practice'));
  assert.deepEqual(Boards.enabledIds({ search: { boards: ['practice'] } }), ['practice']);
  assert.equal(Boards.getBrowser('practice'), practice);
  assert.equal(Boards.forUrl('http://practice.localhost:8765/job.html?id=1'), practice);
  assert.equal(practice.nativeIdFromUrl('http://practice.localhost:8765/job.html?id=2'), '2');
  // Real boards are not hidden.
  for (const id of ['indeed', 'mwejobs']) assert.equal(Boards.get(id).hidden, false, id);
});
test('batchStopAfterWalls defaults to null (Indeed 2); revisitable is false only for a board whose jobUrl() is null', () => {
  assert.equal(Boards.buildRegistry([{ file: 'acme-web.js', mod: browserMod }]).get('acme-web').batchStopAfterWalls, null);
  assert.equal(Boards.get('indeed').batchStopAfterWalls, 2);
  assert.equal(Boards.revisitable({ board: 'indeed', nativeId: 'abc' }), true);
  assert.equal(Boards.revisitable({ board: 'mwejobs', nativeId: '1' }), false);
  assert.equal(Boards.revisitable({ board: 'greenhouse', nativeId: '1' }), true, 'feed boards return an empty URL, not null');
  assert.equal(Boards.revisitable({ board: 'nope', nativeId: '1' }), true, 'an unknown board reaches the caller\'s error path');
});

test('_template-feed.js exists and the loader skips it', () => {
  assert.ok(fs.existsSync(path.join(Boards.DIR, '_template-feed.js')));
  assert.ok(!Boards.ids().some(id => id.startsWith('_') || id === 'template-feed'));
});

test('terms record: null by default, present on the real browser boards, unreviewed boards listed as a note', () => {
  const Health = require('../scripts/lib/health.js');
  const b = Boards.buildRegistry([{ file: 'acme-web.js', mod: browserMod }]).get('acme-web');
  assert.deepEqual(b.terms, { url: null, reviewed: null, permitted: null });
  assert.equal(Boards.termsReviewed(b), false);
  for (const id of ['indeed', 'mwejobs']) {
    const mod = require(`../scripts/boards/${id}.js`);
    assert.deepEqual(Object.keys(mod.terms).sort(), ['permitted', 'reviewed', 'url'], id);
  }
  const reviewed = { ...b, id: 'ok-board', terms: { url: 'https://web.example/terms', reviewed: '2026-11-26', permitted: 'personal use' } };
  assert.equal(Boards.termsReviewed(reviewed), true);
  assert.deepEqual(Health.termsNotes([reviewed]), []);
  const notes = Health.termsNotes([b, reviewed]);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^Terms of use not reviewed for: acme-web\. /);
});
