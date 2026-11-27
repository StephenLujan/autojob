// pw.js guards: feed board ids are rejected by session/search/extractJobs/nextPage,
// and `session` with no argument and only feed boards configured says so.
//
// pw.js connects to CDP before it looks up the board, so each case runs pw.js in a
// child process with a preload (-r) that replaces `playwright` with a fake
// chromium (connectOverCDP returns a fake browser whose page throws if it is
// navigated) and replaces ./lib/context with an in-memory applicant. No Chrome
// is launched and no applicant folder is read or written.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PW = path.resolve(__dirname, '..', 'scripts', 'pw.js');
const FEED_MSG = 'is a feed board; it is fetched with scripts/fetch_feeds.js, not the browser';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-feed-'));
const PRELOAD = path.join(tmp, 'preload.js');
fs.writeFileSync(PRELOAD, `
const Module = require('module');
const orig = Module._load;
const fail = (what) => () => { throw new Error('REAL BROWSER USED: ' + what); };
const fakePage = {
  url: () => 'https://example.com/', isClosed: () => false,
  waitForLoadState: async () => {}, evaluate: async () => '',
  goto: fail('goto'), frames: () => [], mainFrame: () => ({}),
};
const fakeContext = { pages: () => [fakePage], on: () => {} };
const fakeBrowser = { contexts: () => [fakeContext], newContext: async () => fakeContext, close: async () => {} };
const chromium = { connectOverCDP: async () => fakeBrowser, launch: fail('launch') };
Module._load = function (request, parent, isMain) {
  if (request === 'playwright') return { chromium };
  if (/lib[\\\\/]context$/.test(request)) {
    return { getContext: () => ({
      id: 't', cdpUrl: 'http://127.0.0.1:1', paths: JSON.parse(process.env.FAKE_PATHS), resumePath: null,
      argv: process.argv.slice(2),
      profile: JSON.parse(process.env.FAKE_PROFILE),
    }) };
  }
  return orig.apply(this, arguments);
};
`);
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
// A temp applicant folder, so pw.js's lock and guard files land there.
const dir = path.join(tmp, 'applicant');
const jobsDir = path.join(dir, 'jobs');
const PATHS = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };

function runPw(args, profile) {
  const r = spawnSync(process.execPath, ['-r', PRELOAD, PW, ...args], {
    encoding: 'utf8', timeout: 30000,
    env: { ...process.env, FAKE_PROFILE: JSON.stringify(profile), FAKE_PATHS: JSON.stringify(PATHS) },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { status: r.status, json, stderr: r.stderr };
}

const profile = { search: { boards: ['greenhouse'] } };

for (const action of ['session', 'search', 'extractJobs', 'nextPage']) {
  test(`pw.js ${action} rejects a feed board id`, () => {
    const args = action === 'search' ? [action, 'greenhouse', 'analyst'] : [action, 'greenhouse'];
    const r = runPw(args, profile);
    assert.notStrictEqual(r.status, 0);
    assert.ok(r.json && r.json.ok === false, r.stderr);
    assert.ok(r.json.error.includes('greenhouse'), r.json.error);
    assert.ok(r.json.error.includes(FEED_MSG), r.json.error);
  });
}

test('pw.js session with no argument and only feed boards configured exits non-zero', () => {
  for (const boards of [['greenhouse', 'lever'], ['ashby']]) {
    const r = runPw(['session'], { search: { boards } });
    assert.notStrictEqual(r.status, 0);
    assert.ok(r.json && r.json.ok === false, r.stderr);
    assert.match(r.json.error, /no browser board is configured/);
    assert.match(r.json.error, /fetch_feeds\.js/);
  }
});
