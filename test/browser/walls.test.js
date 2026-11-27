// resolve_addresses.js and verify_shortlist.js against a local test board: an anti-bot
// wall stops that board after the first job, pauses it for later runs (guard file), and
// exits 3; the daily page budget stops it the same way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';

const HOST = 'board.localhost'; // Chromium resolves *.localhost to the loopback address
const WALL = '<!doctype html><html><body><h1>Just a moment</h1><p>Please verify you are human.</p></body></html>';
const JOB = '<!doctype html><html><body><h1>Cook</h1><p>Work at 100 Main Street, Baltimore, MD 21201.</p></body></html>';

function boardSource(origin) {
  const base = origin.replace('127.0.0.1', HOST);
  return `module.exports = {
  id: 'testboard', name: 'TestBoard', hosts: [${JSON.stringify(HOST)}],
  accountUrl: ${JSON.stringify(base + '/account')},
  searchUrl: ({ query }) => ${JSON.stringify(base + '/search?q=')} + encodeURIComponent(query),
  jobUrl: id => ${JSON.stringify(base + '/job/')} + id,
  extractCards: () => [],
  blockedText: /verify you are human/i,
  pageDelayMs: [10, 20],
  settleMs: 50,
};\n`;
}

async function setup(t, routes, profile = {}, status = 'new') {
  const hits = [];
  const served = {};
  for (const [p, html] of Object.entries(routes)) {
    served[p] = (req, res) => { hits.push(p); res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); };
  }
  const server = await H.startServer(served);
  const base = server.origin.replace('127.0.0.1', HOST);
  const jobs = [1, 2, 3].map(n => ({
    jobId: `testboard:${n}`, board: 'testboard', nativeId: String(n), title: `Job ${n}`, company: 'Co',
    location: 'Baltimore, MD', url: `${base}/job/${n}`, status, ...(status === 'shortlisted' ? { shortlistRank: n } : {}),
  }));
  const repo = await H.makeRepo({ profile, jobs, boards: { 'testboard.js': boardSource(server.origin) } });
  const chrome = await H.startChrome(repo.root, repo.port);
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  return { repo, hits };
}
const loadJobs = repo => JSON.parse(fs.readFileSync(path.join(repo.dir, 'jobs', 'jobs.json'), 'utf8'));

test('a wall stops the board after the first job, pauses it for the next run, exit 3', { skip }, async t => {
  const { repo, hits } = await setup(t, { '/job/1': WALL, '/job/2': JOB, '/job/3': JOB });
  const r = await H.runScript(repo.root, 'resolve_addresses.js');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /Stopped TestBoard at an anti-bot wall; 2 job\(s\) left for a later run\./);
  assert.match(r.stdout, /A person clears the check in the Chrome window/);
  assert.deepEqual(hits, ['/job/1']);
  const guard = JSON.parse(fs.readFileSync(path.join(repo.dir, 'guard', 'testboard.json'), 'utf8'));
  assert.ok(guard.blockedUntil > Date.now() + 14 * 60000, 'paused about 15 min');
  assert.ok(loadJobs(repo).every(j => j.addressResolved === undefined), 'walled jobs are left for a later run');

  const again = await H.runScript(repo.root, 'resolve_addresses.js');
  assert.equal(again.status, 3, again.stdout + again.stderr);
  assert.match(again.stdout, /Stopped TestBoard: it is paused after an earlier wall; 3 job\(s\) left for a later run\./);
  assert.deepEqual(hits, ['/job/1'], 'no page loaded while paused');
});

test('verify_shortlist.js stops a board at its first wall too: the rest are NOT CHECKED, exit 3', { skip }, async t => {
  const { repo, hits } = await setup(t, { '/job/1': WALL, '/job/2': JOB, '/job/3': JOB }, {}, 'shortlisted');
  const r = await H.runScript(repo.root, 'verify_shortlist.js');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.deepEqual(hits, ['/job/1']);
  assert.match(r.stdout, /Job 1: ANTI-BOT WALL/);
  assert.match(r.stdout, /Job 2: NOT CHECKED: TestBoard showed an anti-bot wall earlier in this run/);
  assert.match(r.stdout, /Job 3: NOT CHECKED/);
  const guard = JSON.parse(fs.readFileSync(path.join(repo.dir, 'guard', 'testboard.json'), 'utf8'));
  assert.ok(guard.blockedUntil > Date.now() + 14 * 60000, 'paused about 15 min');
  assert.ok(loadJobs(repo).every(j => j.status === 'shortlisted'), 'no job changed status');
});

test('the daily page budget stops the board the same way', { skip }, async t => {
  const { repo, hits } = await setup(t, { '/job/1': JOB, '/job/2': JOB, '/job/3': JOB },
    { policies: { submit: 'approve-each', dailyPageBudget: { testboard: 1 } } });
  const r = await H.runScript(repo.root, 'resolve_addresses.js');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.deepEqual(hits, ['/job/1']);
  assert.match(r.stdout, /policies\.dailyPageBudget\.testboard/);
  assert.match(r.stdout, /Stopped TestBoard: its daily page budget is used up; 2 job\(s\) left for a later run\./);
  assert.equal(loadJobs(repo).find(j => j.jobId === 'testboard:1').resolvedAddress, '100 Main Street, Baltimore, MD 21201');
});
