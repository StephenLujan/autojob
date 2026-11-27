// Feature: employer-ats-feeds, Properties 4-7 (feed board card parsing and request handling).
// Hand-rolled randomized loops (>= 100 iterations). Every test passes a stub fetchImpl; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const greenhouse = require('../scripts/boards/greenhouse.js');
const lever = require('../scripts/boards/lever.js');
const ashby = require('../scripts/boards/ashby.js');
const { makeRes, stub, neverResolves } = require('./fixtures/feeds/stubs.js');

const ITER = 100;

// Deterministic PRNG so a failure is reproducible.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const mk = seed => {
  const r = rng(seed);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = arr => arr[int(0, arr.length - 1)];
  const word = () => { let w = ''; const n = int(3, 8); for (let i = 0; i < n; i++) w += 'abcdefghijklmnopqrstuvwxyz'[int(0, 25)]; return w; };
  return { r, int, pick, word };
};

const BOARDS = [
  { name: 'greenhouse', board: greenhouse, type: 'Greenhouse' },
  { name: 'lever', board: lever, type: 'Lever' },
  { name: 'ashby', board: ashby, type: 'Ashby' },
];

const jsonStub = body => stub(async () => makeRes({ body }));
const Q = { slug: 'acme', company: 'Acme Corp', timeoutMs: 5000 };

// Raw feed entries in each vendor's shape.
function rawGreenhouse(g, o = {}) {
  const id = o.id ?? g.int(1, 9e9);
  return { id, title: o.title ?? g.word(), location: { name: o.location ?? 'Towson, MD' }, absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}`, content: o.content ?? '' };
}
function rawLever(g, o = {}) {
  const id = o.id ?? `${g.word()}-${g.int(1, 9999)}`;
  return {
    id, text: o.title ?? g.word(), categories: { location: o.location ?? 'Towson, MD' },
    hostedUrl: `https://jobs.lever.co/acme/${id}`, applyUrl: `https://jobs.lever.co/acme/${id}/apply`,
    descriptionPlain: o.descriptionPlain ?? '', lists: o.lists ?? [], additionalPlain: '',
    ...(o.workplaceType !== undefined ? { workplaceType: o.workplaceType } : {}),
  };
}
function rawAshby(g, o = {}) {
  const id = o.id ?? `${g.word()}-${g.int(1, 9999)}`;
  return {
    id, title: o.title ?? g.word(), location: o.location ?? 'Towson, MD',
    jobUrl: `https://jobs.ashbyhq.com/acme/${id}`, applyUrl: `https://jobs.ashbyhq.com/acme/${id}/application`,
    ...(o.descriptionHtml !== undefined ? { descriptionHtml: o.descriptionHtml } : {}),
    ...(o.descriptionPlain !== undefined ? { descriptionPlain: o.descriptionPlain } : {}),
    ...(o.workplaceType !== undefined ? { workplaceType: o.workplaceType } : {}),
  };
}
const responseFor = (name, raws) => (name === 'lever' ? raws : { jobs: raws });
const rawFor = { greenhouse: rawGreenhouse, lever: rawLever, ashby: rawAshby };
const idOf = raw => raw.id;

// Property 4
test('Property 4: nativeId matches the feed id; url, ats.url and ats.type are populated per board', async () => {
  for (const { name, board, type } of BOARDS) {
    for (let i = 0; i < ITER; i++) {
      const g = mk(1000 + i);
      const n = g.int(0, 6);
      const raws = Array.from({ length: n }, () => rawFor[name](g));
      const fi = jsonStub(responseFor(name, raws));
      const cards = await board.fetch({ ...Q, fetchImpl: fi });
      assert.equal(fi.calls.length, 1);
      assert.equal(cards.length, raws.length);
      cards.forEach((c, k) => {
        assert.equal(c.nativeId, String(idOf(raws[k])), `${name} iter ${i}`);
        assert.ok(c.url && typeof c.url === 'string', 'url populated');
        assert.ok(c.ats && c.ats.url, 'ats.url populated');
        assert.equal(c.ats.type, type);
        assert.equal(c.company, Q.company);
        assert.equal('reqId' in c.ats, false);
      });
    }
  }
});

// Property 5
const TAGS = [['<p>', '</p>'], ['<b>', '</b>'], ['<li>', '</li>'], ['<div class="x">', '</div>'], ['<span style="a:b">', '</span>'], ['<h2>', '</h2>']];
const ENTS = [['&amp;', '&'], ['&quot;', '"'], ['&#39;', "'"], ['&#65;', 'A'], ['&#x42;', 'B'], ['&#233;', '\u00e9']];
function genHtml(g) {
  const words = []; const chars = []; let html = '';
  const n = g.int(1, 8);
  for (let k = 0; k < n; k++) {
    const w = g.word() + g.word(); words.push(w);
    let piece = w;
    if (g.r() < 0.6) { const [e, ch] = g.pick(ENTS); piece += ` ${e} `; chars.push(ch); }
    if (g.r() < 0.7) { const [o, c] = g.pick(TAGS); piece = `${o}${piece}${c}`; }
    if (g.r() < 0.2) piece += '<br/>';
    html += piece + ' ';
  }
  return { html, words, chars };
}
const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function checkPlain(desc, { words, chars }, label) {
  assert.doesNotMatch(desc, /<\/?[a-z][^>]*>/i, `${label}: tag markup left in ${JSON.stringify(desc)}`);
  assert.doesNotMatch(desc, /&(#\d+|#x[0-9a-f]+|amp|quot|nbsp);/i, `${label}: undecoded entity in ${JSON.stringify(desc)}`);
  for (const w of words) assert.ok(desc.includes(w), `${label}: lost word ${w}`);
  for (const c of chars) assert.ok(desc.includes(c), `${label}: lost decoded char ${c}`);
}
test('Property 5: description conversion strips tags and decodes entities', async () => {
  for (let i = 0; i < ITER; i++) {
    const g = mk(2000 + i);
    const sample = genHtml(g);
    // Greenhouse: `content` is entity-escaped HTML.
    let cards = await greenhouse.fetch({ ...Q, fetchImpl: jsonStub({ jobs: [rawGreenhouse(g, { content: escapeHtml(sample.html) })] }) });
    checkPlain(cards[0].description, sample, `greenhouse ${i}`);
    // Lever: lists[].content is tagged HTML.
    cards = await lever.fetch({ ...Q, fetchImpl: jsonStub([rawLever(g, { lists: [{ text: 'Duties', content: sample.html }] })]) });
    checkPlain(cards[0].description, sample, `lever ${i}`);
    // Ashby: descriptionHtml fallback, and descriptionPlain path.
    cards = await ashby.fetch({ ...Q, fetchImpl: jsonStub({ jobs: [rawAshby(g, { descriptionHtml: sample.html })] }) });
    checkPlain(cards[0].description, sample, `ashby html ${i}`);
    cards = await ashby.fetch({ ...Q, fetchImpl: jsonStub({ jobs: [rawAshby(g, { descriptionPlain: sample.html })] }) });
    checkPlain(cards[0].description, sample, `ashby plain ${i}`);
  }
});

// Property 6
const LOCATIONS = ['Remote', 'remote', 'Remote - US', 'Towson, MD (Remote)', 'Baltimore, MD', 'Hybrid Baltimore', 'Remoteville, OH', 'Telecommute', 'Anywhere remote-friendly', '', 'NYC or REMOTE'];
const hasRemoteWord = loc => /\bremote\b/i.test(loc);
test('Property 6: structured workplace first, otherwise location-text hint only', async () => {
  const leverMap = { 'on-site': 'onsite', remote: 'remote', hybrid: 'hybrid' };
  const ashbyMap = { OnSite: 'onsite', Remote: 'remote', Hybrid: 'hybrid' };
  for (let i = 0; i < ITER; i++) {
    const g = mk(3000 + i);
    const location = g.pick(LOCATIONS);

    // Greenhouse never has a structured value.
    let [c] = await greenhouse.fetch({ ...Q, fetchImpl: jsonStub({ jobs: [rawGreenhouse(g, { location })] }) });
    assert.equal(c.workplace, undefined);
    assert.equal(c.workplaceHint, hasRemoteWord(location) ? 'remote' : undefined);

    // Lever: structured value wins over location text; unspecified/missing falls back to the hint.
    const lv = g.pick([...Object.keys(leverMap), 'unspecified', undefined]);
    [c] = await lever.fetch({ ...Q, fetchImpl: jsonStub([rawLever(g, { location, workplaceType: lv })]) });
    if (lv in leverMap) {
      assert.equal(c.workplace, leverMap[lv]);
      assert.equal(c.workplaceHint, undefined);
    } else {
      assert.equal(c.workplace, undefined);
      assert.equal(c.workplaceHint, hasRemoteWord(location) ? 'remote' : undefined);
    }

    const av = g.pick([...Object.keys(ashbyMap), 'Unknown', undefined]);
    [c] = await ashby.fetch({ ...Q, fetchImpl: jsonStub({ jobs: [rawAshby(g, { location, workplaceType: av })] }) });
    if (av in ashbyMap) {
      assert.equal(c.workplace, ashbyMap[av]);
      assert.equal(c.workplaceHint, undefined);
    } else {
      assert.equal(c.workplace, undefined);
      assert.equal(c.workplaceHint, hasRemoteWord(location) ? 'remote' : undefined);
    }
  }
});

// Property 7
test('Property 7a: a never-resolving request rejects with code timeout near timeoutMs', async () => {
  for (const { name, board } of BOARDS) {
    for (let i = 0; i < ITER; i++) {
      const g = mk(4000 + i);
      const timeoutMs = g.int(1, 15);
      const fi = neverResolves();
      const t0 = Date.now();
      const e = await board.fetch({ ...Q, timeoutMs, fetchImpl: fi }).then(() => null, err => err);
      const dt = Date.now() - t0;
      assert.ok(e, `${name} ${i}: expected rejection`);
      assert.equal(e.code, 'timeout');
      assert.equal(e.slug, Q.slug);
      assert.equal(fi.calls.length, 1);
      assert.ok(dt >= timeoutMs - 3, `${name}: rejected too early (${dt}ms < ${timeoutMs}ms)`);
      assert.ok(dt < timeoutMs + 500, `${name}: rejected too late (${dt}ms for ${timeoutMs}ms)`);
    }
  }
});

test('Property 7b: a raw entry that breaks response mapping rejects with invalid-response', async () => {
  const BAD = {
    greenhouse: [null, undefined],
    lever: [null, 7, { text: 'no id' }, (g) => rawLever(g, { lists: [null] })],
    ashby: [null, undefined],
  };
  for (const { name, board } of BOARDS) {
    for (let i = 0; i < ITER; i++) {
      const g = mk(5000 + i);
      let bad = g.pick(BAD[name]);
      if (typeof bad === 'function') bad = bad(g);
      const before = Array.from({ length: g.int(0, 3) }, () => rawFor[name](g));
      const after = Array.from({ length: g.int(0, 3) }, () => rawFor[name](g));
      const fi = jsonStub(responseFor(name, [...before, bad, ...after]));
      const e = await board.fetch({ ...Q, fetchImpl: fi }).then(() => null, err => err);
      assert.ok(e, `${name} ${i}: expected rejection`);
      assert.equal(e.code, 'invalid-response', `${name} ${i}: got ${e.constructor.name}: ${e.message}`);
      assert.equal(e.type, name);
      assert.equal(e.slug, Q.slug);
      assert.equal(e.company, Q.company);
      assert.equal(fi.calls.length, 1);
    }
  }
});
