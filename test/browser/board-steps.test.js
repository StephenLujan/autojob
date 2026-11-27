// The real MWEJobs step lists (scripts/boards/mwejobs.js signIn, search,
// recordApplication) run by pw.js against local pages: the captured, scrubbed
// signed-in search form (test/fixtures/boards/), a synthetic record form and small
// login/job pages, served from a test board whose hosts and URLs point to the local
// server. recordApplication never clicks Save; a step that targets Save is refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('./harness');
const skip = !H.chromiumAvailable() && 'Playwright Chromium is not installed';
const HOST = 'board.localhost'; // Chromium resolves *.localhost to the loopback address
const FIXTURES = path.join(__dirname, '..', 'fixtures', 'boards');
const SEARCH_FORM = H.offline(fs.readFileSync(path.join(FIXTURES, 'mwejobs-search-form-signedin.html'), 'utf8'));
const RECORD_FORM = fs.readFileSync(path.join(FIXTURES, 'mwejobs-record-form.synthetic.html'), 'utf8');
const GOOD = 'Good-Pass-4417';
const SAVE = '#ctl00_Main_content_ucOnlineApplication_btnSave';

const html = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const LOGIN = html('MWEJobs - Sign In', `<div><a href="/vosnet/LoginIntro2.aspx">Sign In</a></div>
<form method="post" action="/vosnet/LoginIntro2.aspx">
  <label for="ctl00_Main_content_txtUserName">User Name</label><input id="ctl00_Main_content_txtUserName" name="ctl00$Main_content$txtUserName">
  <label for="ctl00_Main_content_txtPassword">Password</label><input type="password" id="ctl00_Main_content_txtPassword" name="ctl00$Main_content$txtPassword">
  <input type="submit" id="ctl00_Main_content_cmdLoginButt" name="ctl00$Main_content$cmdLoginButt" value="Sign In">
</form>`);
const HOME = html('MWEJobs - Job Seeker Services', '<div><a href="#">Sign Out</a></div><h1>Welcome, Test Applicant</h1>');
const LOGIN_FAILED = html('MWEJobs - Sign In', '<div><a href="/vosnet/LoginIntro2.aspx">Sign In</a></div><p>Your login information is incorrect.</p>');
const RESULTS = html('MWEJobs - Job Search Results', '<div><a href="#">Sign Out</a></div><h1>Job Search Results</h1><div class="JCard" id="JCard_1"><div class="JCardHeader2">Analyst</div></div>');
const REFINE = html('MWEJobs - Job Search', '<div><a href="#">Sign Out</a></div><h2>Refine Location Search</h2><button>Baltimore, MD</button><button>Baltimore County, MD</button>');
const JOB = html('MWEJobs - Job Details', '<div><a href="#">Sign Out</a></div><h1>Analyst</h1><a href="/vosnet/applicationsx.aspx?enc=abc">Track your application status</a>');

function send(res, body) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); }

function boardSource(origin) {
  const base = origin.replace('127.0.0.1', HOST);
  return `const real = require('./mwejobs.js');
module.exports = {
  ...real,
  id: 'testmwe', name: 'TestMWE', hosts: [${JSON.stringify(HOST)}],
  loginUrl: ${JSON.stringify(base + '/vosnet/LoginIntro2.aspx')},
  accountUrl: ${JSON.stringify(base + '/vosnet/jobbanks/jobsearchcriteriaquick.aspx')},
  searchFormUrl: ${JSON.stringify(base + '/vosnet/jobbanks/jobsearchcriteriaquick.aspx')},
  pageDelayMs: [10, 20],
  settleMs: 50,
  actions: { ...real.actions, saveRecord: { description: 'test only', steps: [{ type: 'click', css: ${JSON.stringify(SAVE)} }] } },
};\n`;
}

test('MWEJobs board actions on local pages', { skip }, async t => {
  // The harness records every POST body in server.posts before a route runs.
  let server = null;
  const lastBody = () => server.posts[server.posts.length - 1].body;
  const PATHS = { login: '/vosnet/LoginIntro2.aspx', search: '/vosnet/jobbanks/jobsearchcriteriaquick.aspx', record: '/vosnet/applicationsx.aspx' };
  const posts = { filter: fn => server.posts.map(p => ({ ...p, path: Object.keys(PATHS).find(k => PATHS[k] === p.path) || p.path })).filter(fn) };
  server = await H.startServer({
    [PATHS.login]: (req, res) => send(res, req.method !== 'POST' ? LOGIN : lastBody().includes(encodeURIComponent(GOOD)) ? HOME : LOGIN_FAILED),
    [PATHS.search]: (req, res) => send(res, req.method !== 'POST' ? SEARCH_FORM : /univsearchlocation=[^&]*%2C/.test(lastBody()) ? RESULTS : REFINE),
    '/vosnet/jobbanks/jobdetails.aspx': JOB,
    [PATHS.record]: (req, res) => send(res, RECORD_FORM),
  });
  const base = server.origin.replace('127.0.0.1', HOST);
  const jobUrl = `${base}/vosnet/jobbanks/jobdetails.aspx?enc=abc`;
  const repo = await H.makeRepo({
    env: { MWE_USERNAME: 'tester', MWE_PASSWORD: GOOD },
    profile: { search: { boards: ['testmwe'] } },
    boards: { 'testmwe.js': boardSource(server.origin) },
    jobs: [{ jobId: 'testmwe:77', board: 'testmwe', nativeId: '77', title: 'Analyst', company: 'Acme', status: 'applied',
      appliedDate: '2026-11-26', url: jobUrl, followUps: [{ id: 'mwe-record', label: 'Record it', state: 'pending' }] }],
  });
  const chrome = await H.startChrome(repo.root, repo.port);
  t.after(async () => { await server.close(); await chrome.stop(); H.removeRepo(repo.root); });
  const pw = (...args) => H.runScript(repo.root, 'pw.js', args);

  await t.test('signIn fills both secrets, clicks the login button and sees the signed-in page', async () => {
    const r = await pw('boardAction', 'testmwe', 'signIn');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    assert.equal(r.json.steps, 7);
    assert.ok(!r.stdout.includes(GOOD), 'the password was printed');
    assert.equal(posts.filter(p => p.path === 'login').length, 1);
    assert.ok(posts.filter(p => p.path === 'login')[0].body.includes('tester'));
  });

  await t.test('search fills the captured form (title, location, last 30 days) and opens the results', async () => {
    const r = await pw('search', 'testmwe', 'Software Engineer', 'Baltimore, MD');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    assert.match(r.json.next, /extractJobs testmwe/);
    const body = posts.filter(p => p.path === 'search').pop().body;
    assert.match(body, /univsearchtxtkeywordquick=Software\+Engineer/);
    assert.match(body, /univsearchlocation=Baltimore%2C\+MD/);
    assert.match(body, /ddlWithin=30(&|$)/);
    const url = await pw('url');
    assert.match(url.json.title, /Job Search Results/);
  });

  await t.test('search stops with a hint when MWEJobs asks to refine the location', async () => {
    const r = await pw('search', 'testmwe', 'Cook', 'Baltimore');
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.equal(r.json.stop, 'wrong-page');
    assert.equal(r.json.stepType, 'failText');
    assert.match(r.json.hint, /Baltimore, MD/);
  });

  await t.test('recordApplication fills the record form, reports the applied date and never saves', async () => {
    const go = await pw('goto', jobUrl);
    assert.equal(go.json.ok, true, go.stdout);
    assert.match(go.json.note, /open for the follow-up only/);
    const noJob = await pw('boardAction', 'testmwe', 'recordApplication', 'x');
    assert.equal(noJob.json.ok, false);
    assert.match(noJob.json.error, /--job <jobId>/);
    const note = 'Applied online via https://acme.example/apply, Analyst, 2026-11-26.';
    const r = await pw('boardAction', 'testmwe', 'recordApplication', note, '--job', 'testmwe:77');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    assert.equal(r.json.report.appliedForJobDate, '11/26/2026');
    assert.match(r.json.todayThere, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(r.json.hint, /pw\.js submit testmwe:77 --followup mwe-record/);
    assert.match(r.json.url, /applicationsx\.aspx/);
    const scan = await pw('scan');
    const byId = id => scan.json.fields.find(f => f.id === `ctl00_Main_content_ucOnlineApplication_${id}`) || {};
    assert.equal(byId('rblContacted_0').checked, true);
    assert.equal(byId('ddlContactMethod').value, '4');
    assert.match(byId('txtContactDate1').value || '', /^\d{2}\/\d{2}\/\d{4}$/, 'Today was clicked on the blank date');
    assert.equal(byId('txtStatusDate1').value, '11/26/2026', 'the filled Applied-for-Job date was left alone');
    assert.ok((byId('txtNotes').value || '').startsWith('Applied online via'));
    assert.equal(posts.filter(p => p.path === 'record').length, 0, 'the record form was saved');
    // What the steps set is logged to the job's mwe-record follow-up, for jobs.js review --followup.
    const answersDir = path.join(repo.dir, 'jobs', 'answers');
    const entries = JSON.parse(fs.readFileSync(path.join(answersDir, fs.readdirSync(answersDir)[0]), 'utf8'));
    assert.deepEqual(entries.map(e => [e.followUp, e.field]), [
      ['mwe-record', 'Did you contact this employer?'], ['mwe-record', 'Initial Contact Method'],
      ['mwe-record', 'First Contacted Employer Representative'], ['mwe-record', 'Notes'],
    ]);
  });

  await t.test('a fill by hand with --job and --followup is logged to that follow-up and shown by its review', async () => {
    const noJob = await pw('fill', 'Notes', 'x', '--followup', 'mwe-record');
    assert.equal(noJob.status, 1, noJob.stdout + noJob.stderr);
    assert.match(noJob.json.error, /--followup needs --job/);
    const unknown = await pw('fill', 'Notes', 'x', '--job', 'testmwe:77', '--followup', 'nope');
    assert.equal(unknown.status, 1, unknown.stdout + unknown.stderr);
    assert.match(unknown.json.error, /no pending follow-up "nope"/);
    const note = 'Applied online via https://acme.example/apply, Analyst, 2026-11-25.';
    const r = await pw('--tab', 'applicationsx.aspx', 'fill', 'Notes', note, '--job', 'testmwe:77', '--followup', 'mwe-record');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    const answersDir = path.join(repo.dir, 'jobs', 'answers');
    const entries = JSON.parse(fs.readFileSync(path.join(answersDir, fs.readdirSync(answersDir)[0]), 'utf8'));
    const last = entries[entries.length - 1];
    assert.deepEqual([last.followUp, last.action, last.value], ['mwe-record', 'fill', note]);
    const review = await H.runScript(repo.root, 'jobs.js', ['review', 'testmwe:77', '--followup', 'mwe-record']);
    assert.equal(review.status, 0, review.stdout + review.stderr);
    assert.ok(review.stdout.includes('2026-11-25'), review.stdout);
  });

  await t.test('a step that clicks the record form\'s Save is refused (submit-like)', async () => {
    const r = await pw('boardAction', 'testmwe', 'saveRecord');
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.equal(r.json.stop, 'submit-like');
    assert.equal(posts.filter(p => p.path === 'record').length, 0);
  });

  await t.test('advance on the record form\'s Save is refused (submit-like), by text and by selector', async () => {
    for (const args of [['advance', 'Save'], ['advance', '--css', SAVE]]) {
      const r = await pw('--tab', 'applicationsx.aspx', ...args);
      assert.equal(r.status, 3, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
      assert.equal(r.json.stop, 'submit-like', r.stdout);
    }
    assert.equal(posts.filter(p => p.path === 'record').length, 0, 'advance saved the record form');
  });

  await t.test('the record Save goes through the submit gate, and a fill by hand after the OK needs a new one', async () => {
    const id = 'testmwe:77';
    const fu = ['--tab', 'applicationsx.aspx'];
    const jobs = (...a) => H.runScript(repo.root, 'jobs.js', a);
    const shot = await pw(...fu, 'screenshot', '--review', id, '--followup', 'mwe-record');
    assert.equal(shot.json.ok, true, shot.stdout);
    assert.match(shot.json.screenshot, /mwe-record-testmwe%3A77\.png$/);
    const noOk = await pw(...fu, 'submit', id, '--followup', 'mwe-record');
    assert.equal(noOk.json.stop, 'needs-approval', noOk.stdout);
    assert.equal((await jobs('approve', id, '--followup', 'mwe-record', '--note', 'ok')).status, 0);
    const fix = await pw(...fu, 'fill', 'Notes', 'Changed after the OK.', '--job', id, '--followup', 'mwe-record');
    assert.equal(fix.json.ok, true, fix.stdout);
    assert.equal((await pw(...fu, 'screenshot', '--review', id, '--followup', 'mwe-record')).json.ok, true);
    const stale = await pw(...fu, 'submit', id, '--followup', 'mwe-record');
    assert.equal(stale.json.stop, 'needs-approval', stale.stdout);
    assert.match(stale.json.error, /answers changed after the approval \(1 new entry\)/);
    assert.equal(posts.filter(p => p.path === 'record').length, 0, 'saved without a valid approval');
    assert.equal((await jobs('approve', id, '--followup', 'mwe-record', '--note', 'ok again')).status, 0);
    const saved = await pw(...fu, 'submit', id, '--followup', 'mwe-record');
    assert.equal(saved.json.ok, true, saved.stdout);
    assert.equal(saved.json.followUp, 'mwe-record');
    assert.equal(posts.filter(p => p.path === 'record').length, 1);
  });

  await t.test('a failed sign-in stops once and then blocks signIn', async () => {
    fs.writeFileSync(path.join(repo.dir, '.env'), "MWE_USERNAME='tester'\nMWE_PASSWORD='Wrong-Pass'\n");
    const r = await pw('boardAction', 'testmwe', 'signIn');
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.equal(r.json.stop, 'login-failed');
    assert.equal(r.json.stepType, 'failText');
    assert.ok(r.json.personMustDo);
    const guard = JSON.parse(fs.readFileSync(path.join(repo.dir, 'guard', 'testmwe.json'), 'utf8'));
    assert.ok(guard.loginFailedAt);
    const logins = posts.filter(p => p.path === 'login').length;
    const again = await pw('boardAction', 'testmwe', 'signIn');
    assert.equal(again.status, 3, again.stdout);
    assert.equal(again.json.stop, 'login-blocked');
    assert.equal(posts.filter(p => p.path === 'login').length, logins, 'a blocked sign-in posted the form');
  });
});
