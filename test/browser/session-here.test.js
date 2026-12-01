// pw.js session <board> --here: checks the sign-in on the page that is open now, without
// navigating (an MWEJobs job page kept open during an employer application must stay put).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';
const HOST = 'board.localhost';

const job = signedIn => `<!doctype html><html><head><title>Job</title></head><body>
  <nav>${signedIn ? 'Sign Out' : '<a href="#">Sign In</a>'}</nav><h1>Job Details</h1>
  ${signedIn ? '<a href="#">Track your application status</a>' : ''}</body></html>`;

function boardSource(origin) {
  const base = origin.replace('127.0.0.1', HOST);
  return `module.exports = {
  id: 'testboard', name: 'TestBoard', hosts: [${JSON.stringify(HOST)}],
  accountUrl: ${JSON.stringify(base + '/account')},
  signedIn: () => !Array.from(document.querySelectorAll('a, button')).some(a => /^sign in$/i.test((a.innerText || '').trim())),
  pageState: () => ({ trackLink: Array.from(document.querySelectorAll('a')).some(a => /track your application status/i.test(a.innerText || '')) }),
  searchUrl: ({ query }) => ${JSON.stringify(base + '/search?q=')} + encodeURIComponent(query),
  jobUrl: id => ${JSON.stringify(base + '/job/')} + id,
  extractCards: () => [],
  pageDelayMs: [10, 20],
  settleMs: 50,
};\n`;
}

async function setup(t) {
  const server = await H.startServer({ '/account': '<h1>Account</h1>', '/job-in': job(true), '/job-out': job(false), '/other': '<h1>Other</h1>' });
  const repo = await H.makeRepo({ profile: { search: { boards: ['testboard'] } }, boards: { 'testboard.js': boardSource(server.origin) } });
  const chrome = await H.startChrome(repo.root, repo.port);
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const base = server.origin.replace('127.0.0.1', HOST);
  const run = (...args) => H.runScript(repo.root, 'pw.js', args);
  return { base, run };
}

test('session --here reports sign-in and page state without leaving the page', { skip }, async t => {
  const { base, run } = await setup(t);
  assert.equal((await run('goto', `${base}/job-in`)).json.ok, true);
  const r = await run('session', 'testboard', '--here');
  assert.equal(r.json.ok, true, r.stdout + r.stderr);
  assert.equal(r.json.signedIn, true);
  assert.equal(r.json.here, true);
  assert.deepEqual(r.json.pageState, { trackLink: true });
  assert.equal(r.json.url, `${base}/job-in`);
  const u = await run('url');
  assert.equal(u.json.url, `${base}/job-in`, 'the page was not navigated away');

  assert.equal((await run('goto', `${base}/job-out`)).json.ok, true);
  const out = await run('session', 'testboard', '--here');
  assert.equal(out.json.signedIn, false, out.stdout);
  assert.deepEqual(out.json.pageState, { trackLink: false });
  assert.equal((await run('url')).json.url, `${base}/job-out`);
});

test('session --here refuses a tab that is not on the board', { skip }, async t => {
  const { run } = await setup(t);
  const server2 = await H.startServer({ '/x': '<h1>X</h1>' });
  t.after(() => server2.close());
  assert.equal((await run('goto', `${server2.origin}/x`)).json.ok, true);
  const r = await run('session', 'testboard', '--here');
  assert.equal(r.json.ok, false, r.stdout);
  assert.match(r.json.error, /not a TestBoard page/);
});
