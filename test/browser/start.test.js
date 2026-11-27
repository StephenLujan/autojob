// start.js against a headless Chrome that is already running on the test port (so
// start never launches a window): ok when the window is the applicant's own and the
// board's account page shows the applicant; stop wrong-person (exit 3) when the page
// doesn't show them, or when Chrome runs from another profile folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';
const HOST = 'board.localhost'; // Chromium resolves *.localhost to the loopback address

const page = who => `<!doctype html><html><head><title>Account</title></head><body><nav>Sign Out</nav><h1>My account</h1><p>Welcome, ${who}</p></body></html>`;

function boardSource(origin, { need = ['h1'] } = {}) {
  const base = origin.replace('127.0.0.1', HOST);
  return `module.exports = {
  healthCheck: () => {
    const need = ${JSON.stringify(need)};
    const missing = need.filter(sel => !document.querySelector(sel));
    return { ok: missing.length === 0, missing };
  },
  id: 'testboard', name: 'TestBoard', hosts: [${JSON.stringify(HOST)}],
  accountUrl: ${JSON.stringify(base + '/account')},
  searchUrl: ({ query }) => ${JSON.stringify(base + '/search?q=')} + encodeURIComponent(query),
  jobUrl: id => ${JSON.stringify(base + '/job/')} + id,
  extractCards: () => [],
  showsIdentity: true,
  pageDelayMs: [10, 20],
  settleMs: 50,
};\n`;
}

async function setup(t, who, { ownProfile = true, need } = {}) {
  const server = await H.startServer({ '/account': page(who) });
  const repo = await H.makeRepo({
    profile: { search: { boards: ['testboard'] } },
    boards: { 'testboard.js': boardSource(server.origin, { need }) },
  });
  const chrome = await H.startChrome(repo.root, repo.port,
    ownProfile ? { userDataDir: path.join(repo.dir, 'chrome-profile') } : {});
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  return repo;
}

const check = (r, name) => (r.json.checks || []).find(c => c.check === name) || {};

test('start: ok on the applicant\'s own window and account page', { skip }, async t => {
  const repo = await setup(t, 'Test Applicant');
  const r = await H.runScript(repo.root, 'start.js');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.ok, true, r.stdout);
  assert.equal(r.json.applicant, 'fixture');
  assert.equal(check(r, 'chrome').ok, true);
  assert.ok(!/started now/.test(check(r, 'chrome').detail), 'start launched a Chrome');
  assert.equal(check(r, 'window').ok, true, r.stdout);
  assert.equal(check(r, 'session testboard').ok, true, r.stdout);
  assert.match(check(r, 'session testboard').detail, /signed in as Test Applicant/);
  assert.equal(r.json.personMustDo, null);
  assert.match(r.json.next, /build a new one|jobs\.js next/);
});

test('start: stop wrong-person when the account page does not show the applicant', { skip }, async t => {
  const repo = await setup(t, 'Someone Else');
  const r = await H.runScript(repo.root, 'start.js');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.stop, 'wrong-person');
  assert.match(r.json.personMustDo, /TestBoard is signed in as someone else, or the page didn't show Test Applicant/);
});

test('start: stop layout-changed (exit 4) when the board health check fails', { skip }, async t => {
  const repo = await setup(t, 'Test Applicant', { need: ['h1', '#account-nav'] });
  const r = await H.runScript(repo.root, 'start.js');
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.stop, 'layout-changed');
  assert.equal(r.json.error, "The TestBoard page layout changed. A developer must update scripts/boards/testboard.js (adding-a-job-board.md). Don't improvise selectors.");
  assert.equal(check(r, 'session testboard').ok, false);
  assert.match(check(r, 'session testboard').detail, /missing: #account-nav/);
});

test('start: stop wrong-person when Chrome runs from another profile folder', { skip }, async t => {
  const repo = await setup(t, 'Test Applicant', { ownProfile: false });
  const r = await H.runScript(repo.root, 'start.js');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'wrong-person');
  assert.equal(check(r, 'window').ok, false);
  assert.match(r.json.personMustDo, new RegExp(`The Chrome on port ${repo.port} isn't Test Applicant's own window`));
  assert.equal(check(r, 'session testboard').check, undefined, 'no board session was opened');
});
