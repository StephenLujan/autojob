const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Replace lib/context with a spy before loading fetch_feeds, to prove that
// requiring the module never calls getContext().
const ctxPath = require.resolve('../scripts/lib/context');
let ctxCalls = 0;
const realCtx = require.cache[ctxPath];
require.cache[ctxPath] = {
  id: ctxPath, filename: ctxPath, loaded: true, children: [], paths: [],
  exports: { getContext: () => { ctxCalls++; throw new Error('getContext must not be called on require'); } },
};
const fetchPath = require.resolve('../scripts/fetch_feeds.js');
delete require.cache[fetchPath];
const F = require(fetchPath);
if (realCtx) require.cache[ctxPath] = realCtx; else delete require.cache[ctxPath];

const { titleMatches, locationMatches, marketMatch, resolveEmployer, workplaceOfCard, cityOf } = F;

test('requiring fetch_feeds does not call getContext and exports the matchers', () => {
  assert.equal(ctxCalls, 0);
  for (const k of ['runFeeds', 'marketMatch', 'titleMatches', 'locationMatches', 'resolveEmployer']) {
    assert.equal(typeof F[k], 'function', k);
  }
  assert.equal(F.FETCH_TIMEOUT_MS, 20000);
});

test('titleMatches: whole words, case-insensitive, any title, all words of it', () => {
  const titles = ['Data Analyst', 'Program Manager'];
  assert.equal(titleMatches('Senior DATA analyst II', titles), true);
  assert.equal(titleMatches('Manager, Program Operations', titles), true);
  assert.equal(titleMatches('Data Engineer', titles), false);
  assert.equal(titleMatches('Database Analyst', titles), false); // "Data" is not a whole word
  assert.equal(titleMatches('Anything', []), false);
  assert.equal(titleMatches('Anything', ['   ']), false);
});

test('titleMatches escapes regex metacharacters', () => {
  assert.equal(titleMatches('C++ Developer', ['C++']), true);
  assert.equal(titleMatches('CCC Developer', ['C++']), false);
  assert.equal(titleMatches('Analyst (Data)', ['(Data']), true);
  assert.doesNotThrow(() => titleMatches('x', ['[', '*', '\\']));
});

test('cityOf takes the segment before the first comma', () => {
  assert.equal(cityOf('Baltimore, MD, USA'), 'Baltimore');
  assert.equal(cityOf(''), '');
});

test('locationMatches: whole-word city segment, case-insensitive', () => {
  const locs = ['Baltimore, MD', 'Towson, MD'];
  assert.equal(locationMatches({ location: 'BALTIMORE, Maryland' }, {}, locs), true);
  assert.equal(locationMatches({ location: 'Office in Towson' }, {}, locs), true);
  assert.equal(locationMatches({ location: 'New Baltimorest' }, {}, locs), false);
  assert.equal(locationMatches({ location: 'Austin, TX' }, {}, locs), false);
  assert.equal(locationMatches({ location: '' }, {}, locs), false);
  assert.equal(locationMatches({ location: 'Baltimore' }, {}, []), false);
  // only the city segment counts, not the state
  assert.equal(locationMatches({ location: 'Springfield, MD' }, {}, locs), false);
});

test('allInMarket makes every card match on location', () => {
  const card = { location: 'Nowhere' };
  assert.equal(locationMatches(card, { allInMarket: true }, ['Baltimore, MD']), true);
  assert.equal(locationMatches(card, { allInMarket: false }, ['Baltimore, MD']), false);
  const search = { titles: ['Analyst'], locations: ['Baltimore, MD'] };
  assert.equal(marketMatch({ title: 'Analyst', location: 'Nowhere' }, { allInMarket: true }, search), true);
  assert.equal(marketMatch({ title: 'Cook', location: 'Nowhere' }, { allInMarket: true }, search), false);
});

test('resolveEmployer: plain entry unchanged; reference uses catalogue with own overrides first', () => {
  const plain = { type: 'lever', slug: 'a', company: 'A' };
  assert.equal(resolveEmployer(plain, []), plain);
  const cat = [{ name: 'Acme', type: 'greenhouse', slug: 'acme', company: 'Acme Inc', location: 'Baltimore, MD', allInMarket: true }];
  assert.deepEqual(resolveEmployer({ ref: 'acme' }, cat), {
    type: 'greenhouse', slug: 'acme', company: 'Acme Inc', location: 'Baltimore, MD', allInMarket: true,
  });
  assert.deepEqual(resolveEmployer({ ref: 'ACME', location: 'Towson, MD', allInMarket: false }, cat), {
    type: 'greenhouse', slug: 'acme', company: 'Acme Inc', location: 'Towson, MD', allInMarket: false,
  });
});

test('location override: a resolved employer location replaces the card location before matching', () => {
  const cat = [{ name: 'Acme', type: 'lever', slug: 'acme', company: 'Acme', location: 'Baltimore, MD' }];
  const emp = resolveEmployer({ ref: 'Acme' }, cat);
  const search = { titles: ['Analyst'], locations: ['Baltimore, MD'] };
  const card = { title: 'Analyst', location: 'Austin, TX' };
  assert.equal(marketMatch(card, emp, search), false);
  // runFeeds applies the override this way (Requirement 5.8)
  assert.equal(marketMatch({ ...card, location: emp.location }, emp, search), true);
});

test('workplaceOfCard: workplace, then workplaceHint, then unknown', () => {
  assert.equal(workplaceOfCard({ workplace: 'hybrid', workplaceHint: 'remote' }), 'hybrid');
  assert.equal(workplaceOfCard({ workplaceHint: 'remote' }), 'remote');
  assert.equal(workplaceOfCard({}), null);
});

test('marketMatch remote handling against search.workplace', () => {
  const base = { titles: ['Analyst'], locations: ['Baltimore, MD'] };
  const remote = { title: 'Analyst', location: 'Anywhere', workplace: 'remote' };
  // remote accepted: kept regardless of location text
  assert.equal(marketMatch(remote, {}, { ...base, workplace: ['remote'] }), true);
  // default (absent) accepts all three
  assert.equal(marketMatch(remote, {}, base), true);
  // remote not accepted: dropped even with allInMarket
  assert.equal(marketMatch(remote, { allInMarket: true }, { ...base, workplace: ['onsite', 'hybrid'] }), false);
  // hint-only remote behaves the same
  assert.equal(marketMatch({ title: 'Analyst', location: 'Remote - US', workplaceHint: 'remote' }, {}, { ...base, workplace: ['remote'] }), true);
  // remote still needs a title match
  assert.equal(marketMatch({ ...remote, title: 'Cook' }, {}, base), false);
  // known non-accepted workplace dropped even when location matches
  const hybrid = { title: 'Analyst', location: 'Baltimore, MD', workplace: 'hybrid' };
  assert.equal(marketMatch(hybrid, {}, { ...base, workplace: ['remote'] }), false);
  // accepted non-remote workplace needs a location match
  assert.equal(marketMatch(hybrid, {}, { ...base, workplace: ['hybrid'] }), true);
  assert.equal(marketMatch({ ...hybrid, location: 'Austin, TX' }, {}, { ...base, workplace: ['hybrid'] }), false);
  // unknown workplace: location rule decides
  assert.equal(marketMatch({ title: 'Analyst', location: 'Baltimore, MD' }, {}, { ...base, workplace: ['onsite'] }), true);
  // empty workplace array falls back to default
  assert.equal(marketMatch(remote, {}, { ...base, workplace: [] }), true);
});

test('marketMatch ignores radiusMiles', () => {
  const card = { title: 'Analyst', location: 'Austin, TX' };
  const search = { titles: ['Analyst'], locations: ['Baltimore, MD'] };
  assert.equal(marketMatch(card, {}, { ...search, radiusMiles: 100000 }), false);
  assert.equal(marketMatch({ ...card, location: 'Baltimore' }, {}, { ...search, radiusMiles: 0 }), true);
});

test('fetch_feeds source does not use the browser', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'scripts', 'fetch_feeds.js'), 'utf8');
  assert.doesNotMatch(src, /require\(['"]playwright/);
});
