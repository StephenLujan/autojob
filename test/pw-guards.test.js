// pw.js guards: the CDP lock (busy), pacing across calls (pacedMs), the daily page
// budget, walls, the login guard, re-apply refusals and tab selection.
//
// Same approach as test/pw-feed-board.test.js: pw.js runs in a child process with a
// preload (-r) that replaces `playwright` with fake pages and ./lib/context with an
// in-memory applicant whose folder is a temp dir. No Chrome is launched.
//   FAKE_PAGES  JSON array of open tab URLs (default: one example.com tab)
//   FAKE_SITES  JSON { "<url prefix>": "<body text>" } served to body-text reads
//   FAKE_LOG    file that gets one JSON line per goto / unknown evaluate
//   FAKE_JITTER_MS  replaces the board pacing gap (lib/pacing.js jitterMs)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { localDate } = require('../scripts/lib/applicant');

const ROOT = path.resolve(__dirname, '..');
const PW = path.join(ROOT, 'scripts', 'pw.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-guards-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const PRELOAD = path.join(tmp, 'preload.js');
fs.writeFileSync(PRELOAD, `
const Module = require('module');
const fs = require('fs');
const orig = Module._load;
const LOG = process.env.FAKE_LOG;
const log = o => { if (LOG) fs.appendFileSync(LOG, JSON.stringify(o) + '\\n'); };
const sites = JSON.parse(process.env.FAKE_SITES || '{}');
const bodyFor = url => {
  let best = '', text = '';
  for (const [k, v] of Object.entries(sites)) if (url.startsWith(k) && k.length > best.length) { best = k; text = v; }
  return text;
};
function makePage(url) {
  const p = {
    _url: url,
    url: () => p._url, isClosed: () => false,
    waitForLoadState: async () => {},
    goto: async (u) => { p._url = u; log({ goto: u, at: Date.now() }); },
    evaluate: async (fn, arg) => {
      const src = String(fn);
      if (/^\\(\\)\\s*=>\\s*document\\.title$/.test(src.trim())) return 'Fake title';
      if (/^\\(\\)\\s*=>\\s*document\\.body\\.innerText\\s*\\|\\|\\s*''$/.test(src.trim())) return bodyFor(p._url);
      if (src.includes("querySelectorAll('input, select, textarea')")) return { heading: 'Fake', fields: [], buttons: [], errors: [] };
      log({ evaluate: src.slice(0, 60), arg });
      return { found: true, on: 'fake', label: 'fake field', id: 'f', name: 'f' };
    },
    frames: () => [], mainFrame: () => ({}),
  };
  return p;
}
const pages = JSON.parse(process.env.FAKE_PAGES || '["https://example.com/"]').map(makePage);
const fakeContext = { pages: () => pages, on: () => {} };
const fakeBrowser = { contexts: () => [fakeContext], newContext: async () => fakeContext, close: async () => {} };
const chromium = { connectOverCDP: async () => fakeBrowser, launch: () => { throw new Error('REAL BROWSER USED'); } };
if (process.env.FAKE_JITTER_MS !== undefined) {
  require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'pacing.js'))}).jitterMs = () => Number(process.env.FAKE_JITTER_MS);
}
Module._load = function (request, parent, isMain) {
  if (request === 'playwright') return { chromium };
  if (/lib[\\\\/]context$/.test(request)) {
    return { getContext: () => ({
      id: 'fixture', cdpUrl: 'http://127.0.0.1:1', paths: JSON.parse(process.env.FAKE_PATHS), resumePath: null,
      argv: process.argv.slice(2), profile: JSON.parse(process.env.FAKE_PROFILE || '{}'),
    }) };
  }
  return orig.apply(this, arguments);
};
`);

let n = 0;
/** A fresh temp applicant folder. */
function applicant(t, { jobs } = {}) {
  const dir = path.join(tmp, `a${++n}`);
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json'), env: path.join(dir, '.env'), guardDir: path.join(dir, 'guard'), cdpLock: path.join(dir, 'cdp.lock') };
  if (jobs) fs.writeFileSync(paths.jobs, JSON.stringify(jobs, null, 2));
  return { paths, logFile: path.join(dir, 'fake.log') };
}

function runPw(a, args, { pages, sites, jitter = 0, profile = {}, env = {} } = {}) {
  const childEnv = {
    ...process.env, AUTOJOB_NO_NOTIFY: '1', AUTOJOB_WALL_RECHECK_MS: '0', ...env,
    FAKE_PATHS: JSON.stringify(a.paths), FAKE_PROFILE: JSON.stringify(profile), FAKE_LOG: a.logFile,
    FAKE_PAGES: JSON.stringify(pages || ['https://example.com/']), FAKE_SITES: JSON.stringify(sites || {}),
    FAKE_JITTER_MS: String(jitter),
  };
  delete childEnv.CDP_URL;
  delete childEnv.AUTOJOB_APPLICANT;
  const r = spawnSync(process.execPath, ['-r', PRELOAD, PW, ...args], { encoding: 'utf8', timeout: 60000, env: childEnv });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
}
const navs = a => (fs.existsSync(a.logFile) ? fs.readFileSync(a.logFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []).filter(e => e.goto);
const guardState = (a, board) => JSON.parse(fs.readFileSync(path.join(a.paths.guardDir, `${board}.json`), 'utf8'));
const writeGuard = (a, board, state) => { fs.mkdirSync(a.paths.guardDir, { recursive: true }); fs.writeFileSync(path.join(a.paths.guardDir, `${board}.json`), JSON.stringify(state)); };

const INDEED_JOB = 'https://www.indeed.com/viewjob?jk=abc123';

test('busy: another live process holding cdp.lock stops pw.js before it attaches', t => {
  const a = applicant(t);
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { stdio: 'ignore' });
  t.after(() => child.kill());
  fs.writeFileSync(a.paths.cdpLock, JSON.stringify({ pid: child.pid, script: 'resolve_addresses.js', since: new Date().toISOString() }));
  const r = runPw(a, ['url']);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'busy');
  assert.match(r.json.error, /Another browser script \(resolve_addresses\.js, pid \d+\) is using fixture's Chrome/);
  assert.ok(fs.existsSync(a.paths.cdpLock), 'the other holder keeps its lock');
});

test('the CDP lock is released when pw.js exits', t => {
  const a = applicant(t);
  const r = runPw(a, ['url']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.ok, true);
  assert.equal(fs.existsSync(a.paths.cdpLock), false);
});

test('pacing: a goto to a board URL records the page; the next goto waits (pacedMs)', t => {
  const a = applicant(t);
  const first = runPw(a, ['goto', INDEED_JOB], { jitter: 4000 });
  assert.equal(first.json.ok, true, first.stdout + first.stderr);
  assert.equal(first.json.pacedMs, undefined);
  const s1 = guardState(a, 'indeed');
  assert.ok(s1.lastNavAt > 0);
  assert.deepEqual(s1.pages, { date: localDate(), count: 1 });
  const second = runPw(a, ['goto', INDEED_JOB], { jitter: 4000 });
  assert.equal(second.json.ok, true, second.stdout + second.stderr);
  assert.ok(second.json.pacedMs > 0 && second.json.pacedMs <= 4000, JSON.stringify(second.json));
  const [g1, g2] = navs(a);
  assert.ok(g2.at - g1.at >= 4000 - 50, `navigations ${g2.at - g1.at} ms apart`);
  assert.equal(guardState(a, 'indeed').pages.count, 2);
});

test('pacing: a non-board URL is not paced or counted', t => {
  const a = applicant(t);
  const r = runPw(a, ['goto', 'https://careers.example.org/job/1'], { jitter: 4000 });
  assert.equal(r.json.ok, true);
  assert.equal(fs.existsSync(a.paths.guardDir), false);
});

test('budget: at the daily limit goto refuses with stop budget and exit 3, without navigating', t => {
  const a = applicant(t);
  writeGuard(a, 'indeed', { pages: { date: localDate(), count: 150 } });
  const r = runPw(a, ['goto', INDEED_JOB]);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'budget');
  assert.match(r.json.error, /150 of 150 page loads used today/);
  assert.match(r.json.error, /policies\.dailyPageBudget\.indeed/);
  assert.ok(r.json.until);
  assert.deepEqual(navs(a), []);
});

test('budget: policies.dailyPageBudget overrides, and pagesLeftToday shows once 20% or less is left', t => {
  const a = applicant(t);
  const profile = { policies: { dailyPageBudget: { indeed: 10 } } };
  writeGuard(a, 'indeed', { pages: { date: localDate(), count: 7 } });
  const r = runPw(a, ['goto', INDEED_JOB], { profile });
  assert.equal(r.json.ok, true, r.stdout);
  assert.equal(r.json.pagesLeftToday, 2);
  writeGuard(a, 'indeed', { pages: { date: localDate(), count: 10 } });
  assert.equal(runPw(a, ['goto', INDEED_JOB], { profile }).json.stop, 'budget');
});

test('wall: a goto that lands on blockedText pauses the board; the next goto refuses with the lift time', t => {
  const a = applicant(t);
  const sites = { 'https://www.indeed.com/': 'Just a moment... Verify you are human' };
  const r = runPw(a, ['goto', INDEED_JOB], { sites });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'wall');
  assert.equal(r.json.blocked, true);
  assert.match(r.json.personMustDo, /If nothing unusual shows, no action is needed/);
  assert.equal(r.json.matched, 'just a moment');
  assert.match(r.json.snippet, /Just a moment/);
  assert.equal(guardState(a, 'indeed').blockedPhrase, 'just a moment');
  const until = new Date(r.json.until).getTime();
  assert.ok(Math.abs(until - (Date.now() + 15 * 60000)) < 60000, 'paused about 15 min');
  assert.equal(guardState(a, 'indeed').blockedUntil, until);
  const lift = new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const again = runPw(a, ['goto', INDEED_JOB]);
  assert.equal(again.status, 3);
  assert.equal(again.json.stop, 'wall');
  assert.ok(again.json.error.includes(`until ${lift}`), again.json.error);
  assert.match(again.json.error, /A person clears the check in the Chrome window/);
  assert.equal(navs(a).length, 1, 'the refused goto did not navigate');
});

test('wall: a phrase deep in a long page body is not a wall', t => {
  const a = applicant(t);
  const body = 'Agile Developer 4. ' + 'Responsibilities and duties of the role. '.repeat(15) + 'Candidates must verify you are human before the interview.';
  const r = runPw(a, ['goto', INDEED_JOB], { sites: { 'https://www.indeed.com/': body } });
  assert.notEqual(r.json && r.json.stop, 'wall', r.stdout + r.stderr);
  assert.equal(guardState(a, 'indeed').blockedUntil, undefined);
});
test('wall: session and search on a wall page return the stop instead of ok', t => {
  const a = applicant(t);
  const sites = { 'https://': 'Additional Verification Required' };
  const s = runPw(a, ['session', 'indeed'], { sites });
  assert.equal(s.status, 3, s.stdout);
  assert.deepEqual([s.json.ok, s.json.stop, s.json.blocked, s.json.board], [false, 'wall', true, 'indeed']);
  const b = applicant(t);
  const q = runPw(b, ['search', 'indeed', 'barista', 'Baltimore, MD'], { sites });
  assert.equal(q.json.stop, 'wall');
  assert.equal(guardState(b, 'indeed').walls.count, 1);
});

test('wall: read on a board page showing blockedText records the wall', t => {
  const a = applicant(t);
  const r = runPw(a, ['read'], { pages: [INDEED_JOB], sites: { 'https://www.indeed.com/': 'Just a moment...' } });
  assert.equal(r.json.stop, 'wall');
  assert.ok(guardState(a, 'indeed').blockedUntil > Date.now());
  const ok = runPw(applicant(t), ['read'], { pages: ['https://example.com/'], sites: { 'https://example.com/': 'Just a moment...' } });
  assert.equal(ok.json.ok, true, 'not a board page: plain read');
});

test('login: a failed MWEJobs sign-in page blocks fillSecret there until the .env changes', t => {
  const a = applicant(t);
  fs.writeFileSync(a.paths.env, "MWE_PASSWORD='wrong'\n");
  const LOGIN = 'https://mwejobs.maryland.gov/vosnet/LoginIntro2.aspx';
  const sites = { [LOGIN]: 'Sign In\nYour login information is incorrect. Please try again.' };
  const env = { MWE_PASSWORD: 'not-a-real-password' };
  const r = runPw(a, ['read'], { pages: [LOGIN], sites });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(r.json.stop, 'login-failed');
  assert.match(r.json.error, /Sign-in to MWEJobs failed at \d\d:\d\d\. Automatic sign-in there is blocked until/);
  assert.ok(r.json.personMustDo);
  const refused = runPw(a, ['fillSecret', '^Password', 'MWE_PASSWORD'], { pages: [LOGIN], sites, env });
  assert.equal(refused.status, 3, refused.stdout);
  assert.equal(refused.json.stop, 'login-blocked');
  assert.match(refused.json.error, /or until the applicant updates applicants\/fixture\/\.env/);
  assert.ok(!refused.stdout.includes('not-a-real-password'));
  const other = runPw(a, ['fillSecret', '^Password', 'MWE_PASSWORD'], { pages: ['https://ats.example.com/login'], env });
  assert.equal(other.json.ok, true, 'other sites are not blocked');
  fs.writeFileSync(a.paths.env, "MWE_PASSWORD='corrected-value'\n");
  const allowed = runPw(a, ['fillSecret', '^Password', 'MWE_PASSWORD'], { pages: [LOGIN], env });
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);
  assert.equal(allowed.json.ok, true);
  assert.equal(allowed.json.value, '(MWE_PASSWORD)');
});

test('already-applied: an applied job\'s ATS URL is refused; its posting only while a follow-up is pending', t => {
  const ATS = 'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/123/apply';
  const POSTING = 'https://mwejobs.maryland.gov/vosnet/jobdetails.aspx?enc=abc';
  const applied = { jobId: 'mwejobs:m1', board: 'mwejobs', nativeId: 'm1', title: 'Analyst', company: 'Acme', status: 'applied',
    appliedDate: '2026-11-20', url: POSTING, ats: { type: 'Workday', url: ATS },
    followUps: [{ id: 'mwe-record', label: 'Record it', state: 'pending' }] };
  const a = applicant(t, { jobs: [applied] });
  const refused = runPw(a, ['goto', `${ATS}/?utm_source=mwe`]);
  assert.equal(refused.status, 3, refused.stdout + refused.stderr);
  assert.equal(refused.json.stop, 'already-applied');
  assert.equal(refused.json.error, "Analyst at Acme was applied to on 2026-11-20. Don't open its application again.");
  assert.equal(runPw(a, ['gotoHere', ATS]).json.stop, 'already-applied');
  const followUp = runPw(a, ['goto', POSTING]);
  assert.equal(followUp.json.ok, true, followUp.stdout);
  assert.equal(followUp.json.note, 'Already applied on 2026-11-20; open for the follow-up only.');
  fs.writeFileSync(a.paths.jobs, JSON.stringify([{ ...applied, followUps: [{ ...applied.followUps[0], state: 'done' }] }]));
  const done = runPw(a, ['goto', POSTING]);
  assert.equal(done.json.stop, 'already-applied');
  assert.deepEqual(navs(a).map(e => e.goto), [POSTING], 'only the follow-up visit navigated');
});

test('choose-tab: with two real tabs a page-changing action needs --tab; read-only actions work', t => {
  const a = applicant(t);
  const pages = ['https://ats.example.com/apply/1', 'https://mail.example.com/inbox', 'about:blank', 'chrome://newtab/'];
  const click = runPw(a, ['click', 'Next'], { pages });
  assert.equal(click.status, 3, click.stdout + click.stderr);
  assert.equal(click.json.stop, 'choose-tab');
  assert.deepEqual(click.json.tabs, ['https://ats.example.com/apply/1', 'https://mail.example.com/inbox']);
  assert.match(click.json.error, /Add --tab "<part of the URL>", or close extra tabs with keepOnly\./);
  for (const action of [['goto', 'https://ats.example.com/apply/2'], ['fill', 'Name', 'x'], ['session', 'indeed']]) {
    assert.equal(runPw(a, action, { pages }).json.stop, 'choose-tab', action[0]);
  }
  const scan = runPw(a, ['scan'], { pages });
  assert.equal(scan.json.ok, true, scan.stdout);
  assert.equal(runPw(a, ['url'], { pages }).json.ok, true);
  const tabbed = runPw(a, ['click', 'Next', '--tab', 'ats.example.com'], { pages });
  assert.equal(tabbed.status, 0, tabbed.stdout + tabbed.stderr);
  assert.equal(tabbed.json.ok, true);
  const one = runPw(a, ['click', 'Next'], { pages: ['https://ats.example.com/apply/1', 'about:blank'] });
  assert.equal(one.json.ok, true, 'one real tab: no --tab needed');
  assert.deepEqual(navs(a), []);
});

test('budget: search and session count pages too', t => {
  const a = applicant(t);
  writeGuard(a, 'indeed', { pages: { date: localDate(), count: 150 } });
  const s = runPw(a, ['search', 'indeed', 'barista', 'Baltimore, MD']);
  assert.equal(s.status, 3);
  assert.equal(s.json.stop, 'budget');
  const sess = runPw(a, ['session', 'indeed']);
  assert.equal(sess.json.stop, 'budget');
  assert.deepEqual(navs(a), []);
});
