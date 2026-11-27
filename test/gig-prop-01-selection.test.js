const test = require('node:test');
const assert = require('node:assert');
const Filters = require('../scripts/lib/filters');

const GIG_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function randomSubset(arr) { return arr.filter(() => Math.random() < 0.5); }

const gigIn = (filters) => filters.map(f => f.id).filter(id => GIG_IDS.includes(id)).sort();

// Feature: gig-and-spam-filter, Property 1: Filter selection is exact and independent
test('Property 1: enabledFor includes a gig filter iff its id is listed, independent of other ids', () => {
  const nonGig = Filters.ids().filter(id => !GIG_IDS.includes(id));
  for (const id of GIG_IDS) assert.ok(Filters.ids().includes(id), `${id} registered`);

  for (let i = 0; i < 200; i++) {
    const gigs = randomSubset(GIG_IDS);
    const others = randomSubset(nonGig);
    const list = shuffle([...gigs, ...others]);
    const profile = { search: { filters: list } };

    const got = Filters.enabledFor(profile);
    assert.deepStrictEqual(gigIn(got), gigs.slice().sort(), `list=${JSON.stringify(list)}`);
    assert.strictEqual(got.length, list.length);

    // Independence: the gig set is the same when the other ids change.
    const otherList = shuffle([...gigs, ...randomSubset(nonGig)]);
    assert.deepStrictEqual(gigIn(Filters.enabledFor({ search: { filters: otherList } })), gigIn(got));

    // Each listed gig filter alone yields exactly itself.
    if (gigs.length) {
      const one = pick(gigs);
      assert.deepStrictEqual(Filters.enabledFor({ search: { filters: [one] } }).map(f => f.id), [one]);
    }
  }
  assert.deepStrictEqual(Filters.enabledFor({ search: {} }), []);
  assert.deepStrictEqual(Filters.enabledFor({}), []);
});
