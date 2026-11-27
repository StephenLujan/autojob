// Board parsers against pages captured from the live sites on 2026-11-26 (scrubbed) and
// synthetic pages for what wasn't captured (walls, expired job, no results). Each page is
// served at its real URL through a Playwright route, and every other request is aborted,
// so nothing reaches the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const FIX = path.join(__dirname, '..', 'fixtures', 'boards');
const indeed = require('../../scripts/boards/indeed.js');
const mwejobs = require('../../scripts/boards/mwejobs.js');

const URLS = { // synthetic pages: the URL they imitate
  'indeed-wall.synthetic': 'https://www.indeed.com/jobs',
  'indeed-job-expired.synthetic': 'https://www.indeed.com/viewjob',
  'indeed-no-results.synthetic': 'https://www.indeed.com/jobs',
  'mwejobs-timeout.synthetic': 'https://mwejobs.maryland.gov/vosnet/timeout.aspx',
  'mwejobs-no-results.synthetic': 'https://mwejobs.maryland.gov/vosnet/jobbanks/joblistsplit.aspx',
  'mwejobs-record-form.synthetic': 'https://mwejobs.maryland.gov/vosnet/jobbanks/applicationsx.aspx',
};
const NAMES = fs.readdirSync(FIX).filter(f => f.endsWith('.html')).map(f => f.replace(/\.html$/, '')).sort();
const urlOf = name => URLS[name] || JSON.parse(fs.readFileSync(path.join(FIX, `${name}.meta.json`), 'utf8')).url;
const cardsOf = name => JSON.parse(fs.readFileSync(path.join(FIX, `${name}.cards.json`), 'utf8'));

let browser = null;
async function open(t, name, html = fs.readFileSync(path.join(FIX, `${name}.html`), 'utf8')) {
  if (!browser) browser = await require('playwright').chromium.launch({ headless: true });
  const context = await browser.newContext();
  t.after(() => context.close());
  const url = urlOf(name);
  await context.route('**/*', route => (route.request().url() === url
    ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html })
    : route.abort()));
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}
test.after(async () => { if (browser) await browser.close(); });

const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k]]));

test('fixtures: every captured page has its meta file; synthetic pages say what they imitate', () => {
  for (const name of NAMES) {
    const head = fs.readFileSync(path.join(FIX, `${name}.html`), 'utf8').slice(0, 300);
    if (name.endsWith('.synthetic')) assert.match(head, /^<!-- synthetic, not captured: .+ -->/, name);
    else assert.ok(fs.existsSync(path.join(FIX, `${name}.meta.json`)), `${name}.meta.json`);
  }
});

test('indeed extractCards: 21 unique jobs, no commute label in any location', { skip }, async t => {
  const page = await open(t, 'indeed-results');
  const cards = await page.evaluate(indeed.extractCards);
  const live = cardsOf('indeed-results');
  const firstOf = [...new Map(live.map(c => [c.nativeId, c])).keys()]
    .map(id => live.find(c => c.nativeId === id));
  assert.equal(live.length, 42, 'the capture had every job twice');
  assert.equal(cards.length, 21);
  assert.equal(new Set(cards.map(c => c.nativeId)).size, 21);
  for (const c of cards) {
    assert.doesNotMatch(c.location, /\bmin\b|·|\n/, `location ${JSON.stringify(c.location)}`);
    assert.ok(c.location, `${c.nativeId} has a location`);
  }
  const keys = ['nativeId', 'title', 'company', 'url'];
  assert.deepEqual(cards.map(c => pick(c, keys)), firstOf.map(c => pick(c, keys)));
  // The commute label is gone, the place stays.
  const withLabel = firstOf.filter(c => /\bmin\b/.test(c.location));
  assert.ok(withLabel.length > 0, 'the capture has locations with a commute label');
  for (const c of withLabel) {
    const got = cards.find(x => x.nativeId === c.nativeId).location;
    assert.equal(got, c.location.split(/\n·\n/).pop(), c.nativeId);
  }
  for (const c of cards) if (c.workplaceHint) assert.match(c.workplaceHint, /^(hybrid|remote)$/);
  assert.equal(await page.evaluate(sel => !!document.querySelector(sel), indeed.nextPageSelector), true);
});

test('mwejobs extractCards: the 10 captured cards', { skip }, async t => {
  const page = await open(t, 'mwejobs-results-10');
  const cards = await page.evaluate(mwejobs.extractCards);
  const live = cardsOf('mwejobs-results-10');
  assert.equal(cards.length, 10);
  const keys = ['nativeId', 'title', 'company', 'location', 'url'];
  assert.deepEqual(cards.map(c => pick(c, keys)), live.map(c => pick(c, keys)));
  // Loosely: styles were removed, so innerText-based fields may differ a little.
  for (const [i, c] of cards.entries()) {
    assert.equal(typeof c.cardText, 'string');
    assert.equal(typeof c.expressedInterest, 'boolean');
    assert.equal(c.occupation, live[i].occupation, `occupation ${i}`);
    assert.equal(c.source, live[i].source, `source ${i}`);
  }
  assert.equal(await page.evaluate(sel => !!document.querySelector(sel), mwejobs.nextPageSelector), true);
});

test('mwejobs signedIn: false on the guest form, true on the signed-in form', { skip }, async t => {
  assert.equal(await (await open(t, 'mwejobs-search-form-guest')).evaluate(mwejobs.signedIn), false);
  assert.equal(await (await open(t, 'mwejobs-search-form-signedin')).evaluate(mwejobs.signedIn), true);
});

test('applyType: company-site on both captured job pages', { skip }, async t => {
  const m = await (await open(t, 'mwejobs-job-detail')).evaluate(mwejobs.applyType);
  assert.equal(m.type, 'company-site', JSON.stringify(m));
  const i = await (await open(t, 'indeed-job-detail')).evaluate(indeed.applyType);
  assert.equal(i.type, 'company-site', JSON.stringify(i));
});

test('blockedText and expiredText match only their synthetic pages', { skip }, async t => {
  const texts = {};
  for (const name of NAMES) texts[name] = await (await open(t, name)).evaluate(() => document.body.innerText || '');
  const matching = re => NAMES.filter(n => re.test(texts[n]));
  assert.deepEqual(matching(indeed.blockedText), ['indeed-wall.synthetic']);
  assert.deepEqual(matching(mwejobs.blockedText), ['mwejobs-timeout.synthetic']);
  assert.deepEqual(matching(indeed.expiredText), ['indeed-job-expired.synthetic']);
  // MWEJobs' expiredText also knows Indeed's wording (MWE lists jobs from other boards).
  assert.deepEqual(matching(mwejobs.expiredText), ['indeed-job-expired.synthetic']);
});
