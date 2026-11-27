// Properties 18 and 21 of employer-ats-feeds: reference resolution and Market_Match.
// Hand-rolled randomized loops, no dependencies.
// Validates: Requirements 3.13, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.9
const test = require('node:test');
const assert = require('node:assert');
const { resolveEmployer, marketMatch } = require('../scripts/fetch_feeds');

const ITER = 300;

// Small deterministic PRNG (mulberry32) so a failure is reproducible from the seed.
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
  pick(arr) { return arr[Math.floor(r() * arr.length)]; },
  shuffle(arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },
  sample(arr, n) { return this.shuffle(arr).slice(0, n); },
});
const recase = (g, s) => g.pick([s, s.toLowerCase(), s.toUpperCase(), s[0].toUpperCase() + s.slice(1)]);

// Disjoint word pools, so presence/absence is known by construction.
const TITLE_WORDS = ['engineer', 'analyst', 'designer', 'planner', 'writer', 'auditor', 'curator', 'editor', 'tester', 'buyer', 'tutor', 'broker'];
const FILLER = ['senior', 'junior', 'lead', 'team', 'global', 'associate', 'principal', 'staff', 'interim'];
const CITIES = ['baltimore', 'towson', 'columbia', 'annapolis', 'bethesda', 'laurel', 'essex', 'dundalk'];
const OTHER_PLACES = ['denver', 'austin', 'boise', 'tulsa', 'omaha', 'reno', 'fargo'];
const WPS = ['remote', 'hybrid', 'onsite'];

test('Property 18: Catalogue_Reference prefers the reference\'s own location/allInMarket', () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(1800 + i));
    const catalogue = Array.from({ length: 1 + g.int(5) }, (_, k) => {
      const e = { name: `Name${k}-${g.int(1000)}`, type: g.pick(['greenhouse', 'lever', 'ashby']), slug: `slug${k}`, company: `Co ${k}` };
      if (g.bool()) e.location = `${g.pick(CITIES)}, MD`;
      if (g.bool()) e.allInMarket = g.bool();
      return e;
    });
    const base = g.pick(catalogue);
    const entry = { ref: g.bool() ? base.name : recase(g, base.name) };
    const hasLoc = g.bool(), hasAll = g.bool();
    if (hasLoc) entry.location = `${g.pick(OTHER_PLACES)}, CO`;
    if (hasAll) entry.allInMarket = g.bool();

    const r = resolveEmployer(entry, catalogue);
    assert.strictEqual(r.type, base.type);
    assert.strictEqual(r.slug, base.slug);
    assert.strictEqual(r.company, base.company);
    assert.strictEqual(r.location, hasLoc ? entry.location : base.location);
    assert.strictEqual(r.allInMarket, hasAll ? entry.allInMarket : base.allInMarket);
  }
  // A non-reference entry passes through unchanged.
  const plain = { type: 'lever', slug: 'x', company: 'X' };
  assert.deepStrictEqual(resolveEmployer(plain, []), plain);
});

test('Property 21: Market_Match = title AND (location OR accepted remote), each sub-rule independent', () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(rng(2100 + i));

    // Titles built from disjoint word groups.
    const tw = g.shuffle(TITLE_WORDS);
    const nTitles = 1 + g.int(3);
    const titles = [];
    for (let k = 0; k < nTitles; k++) titles.push(tw.slice(k * 2, k * 2 + 1 + g.int(2)).filter(Boolean));
    const cleanTitles = titles.filter(t => t.length);
    const searchTitles = cleanTitles.map(t => t.join(' '));

    // Locations: "city, ST"; the city is the segment before the comma.
    const cityList = g.sample(CITIES, 1 + g.int(3));
    const locations = cityList.map(c => `${c}, MD`);

    // Title: matching (a full configured title plus fillers) or not (fillers + words of no title).
    const titleOk = g.bool();
    const titleWords = titleOk
      ? g.pick(cleanTitles).slice()
      : g.sample(TITLE_WORDS.filter(w => !cleanTitles.some(t => t.includes(w))), g.int(2));
    const title = g.shuffle([...titleWords, ...g.sample(FILLER, g.int(3))]).map(w => recase(g, w)).join(g.pick([' ', ' - ', ', '])) || 'x';

    // Location text: includes a configured city as a whole word, or only other places / a longer word embedding a city.
    const locOk = g.bool();
    let locText;
    if (locOk) locText = `${recase(g, g.pick(cityList))}, ${g.pick(['MD', 'Maryland'])}`;
    else locText = g.bool() ? `${g.pick(OTHER_PLACES)}, CO` : `${g.pick(cityList)}ville, MD`;

    // Workplace: structured value, remote hint, or unknown.
    const wp = g.pick([...WPS, undefined, 'hint']);
    const card = { title, location: locText };
    if (wp === 'hint') card.workplaceHint = 'remote';
    else if (wp) card.workplace = wp;
    const effective = wp === 'hint' ? 'remote' : wp;

    // Accepted set: absent => all three.
    const absent = g.bool();
    const accepted = absent ? WPS : g.sample(WPS, 1 + g.int(3));
    const search = { titles: searchTitles, locations };
    if (!absent) search.workplace = accepted;

    const allInMarket = g.int(4) === 0;
    const employer = { type: 'greenhouse', slug: 's', company: 'C', allInMarket };

    const wpOk = !effective || accepted.includes(effective);
    const remotePass = effective === 'remote' && accepted.includes('remote');
    const expected = titleOk && wpOk && (remotePass || allInMarket || locOk);

    const ctx = JSON.stringify({ card, search, allInMarket });
    assert.strictEqual(marketMatch(card, employer, search), expected, ctx);

    // Independence: breaking the title alone always rejects.
    assert.strictEqual(marketMatch({ ...card, title: 'zzz qqq' }, employer, search), false, ctx);
    // Fixing the title alone cannot override an unaccepted workplace.
    const goodTitle = `${cleanTitles[0].join(' ')}`;
    if (effective && !accepted.includes(effective)) {
      assert.strictEqual(marketMatch({ ...card, title: goodTitle }, employer, search), false, ctx);
    }
    // Accepted remote passes regardless of location text (title still required).
    if (accepted.includes('remote')) {
      const rc = { title: goodTitle, location: 'Nowhere Land', workplace: 'remote' };
      assert.strictEqual(marketMatch(rc, { ...employer, allInMarket: false }, search), true, ctx);
    }
    // Non-remote, known-accepted workplace with a bad location is rejected unless allInMarket.
    const nonRemote = accepted.filter(w => w !== 'remote');
    const wc = nonRemote.length ? g.pick(nonRemote) : null;
    if (wc) {
      const bad = { title: goodTitle, location: 'Nowhere Land', workplace: wc };
      assert.strictEqual(marketMatch(bad, { ...employer, allInMarket: false }, search), false, ctx);
      assert.strictEqual(marketMatch(bad, { ...employer, allInMarket: true }, search), true, ctx);
    }
  }
});
