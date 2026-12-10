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

test('indeed extractCards: 20 unique jobs, no commute label in any location', { skip }, async t => {
  const page = await open(t, 'indeed-results');
  const cards = await page.evaluate(indeed.extractCards);
  const live = cardsOf('indeed-results');
  const firstOf = [...new Map(live.map(c => [c.nativeId, c])).keys()]
    .map(id => live.find(c => c.nativeId === id));
  assert.equal(live.length, 40, 'the capture had every job twice, minus the hidden copy');
  assert.equal(cards.length, 20);
  assert.equal(new Set(cards.map(c => c.nativeId)).size, 20);
  assert.ok(!cards.some(c => c.nativeId === 'fedcba9876543210'), 'the aria-hidden decoy card is skipped');
  assert.match(fs.readFileSync(path.join(FIX, 'indeed-results.html'), 'utf8'), /job_fedcba9876543210[^>]*aria-hidden="true"/,
    'the capture holds the hidden decoy the parser must skip');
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

test('indeed extractCards: a card in its own aria-hidden container is skipped; a hidden wrapper with several jobs is kept', { skip }, async t => {
  const card = (jk, title) => `<div class="job_seen_beacon"><a data-jk="${jk}" href="/viewjob?jk=${jk}"><span data-testid="jobTitle">${title}</span></a><span data-testid="text-location">Baltimore, MD</span></div>`;
  const html = '<!-- synthetic, not captured: decoy and dialog-hidden Indeed cards -->\n<html><body>'
    + `<div aria-hidden="true">${card('aaaa1111aaaa1111', 'A')}${card('bbbb2222bbbb2222', 'B')}</div>`
    + `<div aria-hidden="true">${card('cccc3333cccc3333', 'C')}</div>`
    + '</body></html>';
  const page = await open(t, 'indeed-results', html);
  const cards = await page.evaluate(indeed.extractCards);
  assert.deepEqual(cards.map(c => c.nativeId), ['aaaa1111aaaa1111', 'bbbb2222bbbb2222']);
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

test('healthCheck passes on the captured account pages and fails with a selector removed', { skip }, async t => {
  const read = name => fs.readFileSync(path.join(FIX, `${name}.html`), 'utf8');
  const cases = [
    [indeed, 'indeed-account-signedin', 'id="AccountMenu"', '#AccountMenu'],
    [mwejobs, 'mwejobs-search-form-signedin', 'id="ctl00_Main_content_btnSearch"', '#ctl00_Main_content_btnSearch'],
    [mwejobs, 'mwejobs-search-form-guest', 'id="ctl00_Main_content_ddlWithin"', '#ctl00_Main_content_ddlWithin'],
  ];
  for (const [board, name, attr, sel] of cases) {
    assert.deepEqual(await (await open(t, name)).evaluate(board.healthCheck), { ok: true, missing: [] }, name);
    const html = read(name);
    assert.ok(html.includes(attr), `${name} has ${attr}`);
    const broken = html.split(attr).join('id="renamed-by-test"');
    assert.deepEqual(await (await open(t, name, broken)).evaluate(board.healthCheck), { ok: false, missing: [sel] }, `${name} without ${sel}`);
  }
});

test('noResultsText matches only the no-results pages', { skip }, async t => {
  for (const [board, own] of [[indeed, 'indeed-no-results.synthetic'], [mwejobs, 'mwejobs-no-results.synthetic']]) {
    const hits = [];
    for (const name of NAMES) {
      if (board.noResultsText.test(await (await open(t, name)).evaluate(() => document.body.innerText || ''))) hits.push(name);
    }
    assert.ok(hits.includes(own), `${board.id} noResultsText matches ${own}`);
    assert.deepEqual(hits.filter(n => !/no-results\.synthetic$/.test(n)), [], `${board.id} noResultsText on other pages`);
  }
});

test('pw.js extractJobs: 10 cards, an empty search, and exit 4 when the card class is renamed', { skip }, async t => {
  const results = fs.readFileSync(path.join(FIX, 'mwejobs-results-10.html'), 'utf8');
  const renamed = results.replace(/class="JCard( [^"]*)?"/g, 'class="JobCardV2$1"');
  assert.notEqual(renamed, results);
  const server = await H.startServer({
    '/results': H.offline(results),
    '/renamed': H.offline(renamed),
    '/empty': H.offline(fs.readFileSync(path.join(FIX, 'mwejobs-no-results.synthetic.html'), 'utf8')),
  });
  const repo = await H.makeRepo({ profile: { search: { boards: ['mwejobs'] } } });
  const chrome = await H.startChrome(repo.root, repo.port);
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', args);

  let r = await pw('goto', `${server.origin}/renamed`);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = await pw('extractJobs', 'mwejobs');
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'layout-changed');
  assert.match(r.json.error, /The MWEJobs page layout changed\. A developer must update scripts\/boards\/mwejobs\.js \(adding-a-job-board\.md\)\. Don't improvise selectors\./);
  assert.ok(!fs.existsSync(path.join(repo.dir, 'jobs', 'jobs.json')) ||
    JSON.parse(fs.readFileSync(path.join(repo.dir, 'jobs', 'jobs.json'), 'utf8')).length === 0, 'nothing was added');

  r = await pw('goto', `${server.origin}/empty`);
  r = await pw('extractJobs', 'mwejobs');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.scraped, 0);
  assert.equal(r.json.noResults, true);

  r = await pw('goto', `${server.origin}/results`);
  r = await pw('extractJobs', 'mwejobs');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.scraped, 10);
  assert.equal(r.json.added, 10);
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
