// lib/cdp.js pickPage: the tab resolve_addresses.js and verify_shortlist.js navigate.
const test = require('node:test');
const assert = require('node:assert/strict');
const { pickPage } = require('../scripts/lib/cdp');

const tab = (url, closed = false) => ({ name: url, isClosed: () => closed, url: () => url });
const ctxOf = pages => ({ pages: () => pages });

test('picks the last real tab when an MWEJobs-like tab is first and a job tab last', () => {
  const mwe = tab('https://mwejobs.maryland.gov/vosnet/Default.aspx');
  const job = tab('https://www.indeed.com/viewjob?jk=abc');
  assert.equal(pickPage(ctxOf([mwe, job])), job);
});

test('ignores closed tabs and chrome://, blob:, devtools: and recaptcha tabs', () => {
  const real = tab('https://www.indeed.com/viewjob?jk=abc');
  const pages = [real, tab('https://www.indeed.com/viewjob?jk=closed', true), tab('chrome://newtab/'),
    tab('blob:https://www.indeed.com/1234'), tab('devtools://devtools/bundled/inspector.html'),
    tab('https://www.google.com/recaptcha/api2/anchor?k=x')];
  assert.equal(pickPage(ctxOf(pages)), real);
});

test('falls back to the last open tab when none is real', () => {
  const blank1 = tab('about:blank');
  const blank2 = tab('about:blank');
  assert.equal(pickPage(ctxOf([blank1, blank2, tab('https://x.example/', true)])), blank2);
});

test('returns null for no pages', () => {
  assert.equal(pickPage(ctxOf([])), null);
  assert.equal(pickPage(ctxOf([tab('https://x.example/', true)])), null);
});

test('a page whose url() throws is treated as junk', () => {
  const broken = { isClosed: () => false, url: () => { throw new Error('detached'); } };
  const real = tab('https://www.indeed.com/viewjob?jk=abc');
  assert.equal(pickPage(ctxOf([real, broken])), real);
  assert.equal(pickPage(ctxOf([broken])), broken, 'still the last open tab when nothing else is open');
});
