// jobs.js status (the plain sentence builder) and the next-step hints of jobs.js set
// and shortlist. The status command itself is run once with a preload that points
// the applicant context at a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const J = require('../scripts/jobs.js');
const ROOT = path.resolve(__dirname, '..');

const names = { mwejobs: 'MWEJobs', indeed: 'Indeed' };
const nameOf = id => names[id] || id;
const job = (n, status, extra = {}) => ({ jobId: `mwejobs:${n}`, board: 'mwejobs', title: `Job ${n}`, company: `Co ${n}`, status, ...extra });
const now = new Date(2026, 10, 26, 14, 0).getTime();
const until = new Date(2026, 10, 26, 14, 35).toISOString();
const noGuards = { blocks: [], loginBlocks: [], lowBudgets: [] };

test('status: shortlist count, the next job, follow-ups and a paused board', () => {
  const jobs = [
    job(1, 'shortlisted', { shortlistRank: 2, shortlistDate: '2026-11-26' }),
    job(2, 'shortlisted', { shortlistRank: 1, shortlistDate: '2026-11-26', title: 'Software Engineer', company: 'X' }),
    job(3, 'shortlisted', { shortlistRank: 3, shortlistDate: '2026-11-26' }),
    job(4, 'shortlisted', { shortlistRank: 4, shortlistDate: '2026-11-26' }),
    job(5, 'applied', { followUps: [{ id: 'mwe-record', label: 'Record it', state: 'done' }] }),
    job(6, 'new'),
  ];
  const guards = { ...noGuards, blocks: [{ board: 'indeed', until, reason: 'wall' }] };
  assert.equal(J.statusText({ name: 'Stephen Lujan', jobs, guards, nameOf, now }),
    'Stephen Lujan: 4 jobs on the shortlist; next is Software Engineer at X (MWEJobs). Indeed is paused until 14:35 (anti-bot check).');
  const withFollowUp = [...jobs.slice(0, 4), job(5, 'applied', { appliedDate: '2026-11-25', followUps: [{ id: 'mwe-record', label: 'Record it', state: 'pending' }] })];
  assert.equal(J.statusText({ name: 'Stephen Lujan', jobs: withFollowUp, guards: noGuards, nameOf, now }),
    'Stephen Lujan: 4 jobs on the shortlist; next is the mwe-record follow-up for Job 5 at Co 5 (MWEJobs). 1 follow-up pending.');
});

test('status: an unconfirmed Submit and a job in progress come first', () => {
  assert.equal(J.statusText({ name: 'A B', jobs: [job(1, 'shortlisted'), job(2, 'submitted-unconfirmed')], guards: noGuards, nameOf, now }),
    'A B: 2 jobs on the shortlist; next is confirming the Submit for Job 2 at Co 2 (MWEJobs).');
  assert.equal(J.statusText({ name: 'A B', jobs: [job(1, 'shortlisted'), job(2, 'applying:form-filled')], guards: noGuards, nameOf, now }),
    'A B: 2 jobs on the shortlist; next is Job 2 at Co 2 (MWEJobs), already started (applying:form-filled).');
});

test('status: an empty shortlist mentions new jobs to review', () => {
  assert.equal(J.statusText({ name: 'A B', jobs: [job(1, 'new'), job(2, 'skipped')], guards: noGuards, nameOf, now }),
    'A B: the shortlist is empty. 1 new job to review.');
  assert.equal(J.statusText({ name: 'A B', jobs: [], guards: noGuards, nameOf, now }), 'A B: the shortlist is empty.');
});

test('nextHint for each new status', () => {
  const j = job(1, 'applying:reached-ats', { ats: { type: 'Workday', url: 'https://acme.wd5.myworkdayjobs.com/x' } });
  assert.match(J.nextHint(j, 'applying:reached-ats', '.kiro/steering/ats-icims.md'), /^Read \.kiro\/steering\/ats-icims\.md \(only that file\)/);
  assert.match(J.nextHint(j, 'applying:reached-ats'), /^Read \.kiro\/steering\/ats-workday\.md/);
  assert.match(J.nextHint(job(2, 'applying:reached-ats'), 'applying:reached-ats'), /board-mwejobs\.md/);
  const filled = J.nextHint(j, 'applying:form-filled');
  for (const step of ['pw.js screenshot --review mwejobs:1', 'jobs.js review mwejobs:1', 'jobs.js approve mwejobs:1', 'pw.js submit mwejobs:1']) assert.ok(filled.includes(step), step);
  assert.ok(filled.indexOf('screenshot') < filled.indexOf('review mwejobs') && filled.indexOf('approve') < filled.indexOf('submit'));
  assert.match(J.nextHint(job(3, 'applied', { followUps: [{ id: 'mwe-record', label: 'Record the application in MWEJobs', state: 'pending' }] }), 'applied'),
    /^Follow-up now: Record the application in MWEJobs\. Then node scripts\/jobs\.js followup mwejobs:3 mwe-record done/);
  assert.equal(J.nextHint(job(4, 'applied', { followUps: [] }), 'applied'), 'node scripts/jobs.js next');
  for (const closed of ['skipped', 'failed-abandoned', 'expired']) assert.equal(J.nextHint(job(5, closed), closed), 'node scripts/jobs.js next');
  assert.match(J.nextHint(job(6, 'submitted-unconfirmed'), 'submitted-unconfirmed'), /Never click Submit again/);
  assert.equal(J.nextHint(job(7, 'new'), 'new'), null);
  assert.doesNotMatch(J.SHORTLIST_NEXT, /verify_shortlist/);
  assert.match(J.SHORTLIST_NEXT, /shortlist-file/);
});

test('shortlistNext names verify_shortlist.js only for jobs whose page was last read more than 3 days ago', () => {
  // jobs.js shortlist sets shortlistDate to today, so every job here was shortlisted today unless it says otherwise.
  const ind = (n, extra) => ({ jobId: `indeed:${n}`, board: 'indeed', nativeId: String(n), status: 'shortlisted', shortlistDate: '2026-12-10', foundDate: '2026-11-20', ...extra });
  const read = fetchedDate => ({ postingText: { fetchedDate } });
  const today = '2026-12-10';
  const fresh = ind(1, read('2026-12-10'));
  const threeDays = ind(2, read('2026-12-07'));
  assert.equal(J.shortlistNext([fresh, threeDays], today), J.SHORTLIST_NEXT);
  const oldRead = ind(3, read('2026-12-06')); // shortlisted today, but its page was read 4 days ago
  const oldMwe = job(4, 'shortlisted', { foundDate: '2026-11-20', ...read('2026-12-01') });
  const oldApplied = ind(5, { status: 'applied', ...read('2026-12-01') });
  const verified = ind(6, { ...read('2026-12-01'), verifiedDate: '2026-12-09' }); // verify_shortlist.js read it since
  const neverRead = ind(7, {}); // no page read: the age counts from foundDate
  const oldShortlistNewRead = ind(8, { ...read('2026-12-09'), shortlistDate: '2026-12-01' }); // an old shortlistDate alone doesn't count
  const next = J.shortlistNext([fresh, threeDays, oldRead, oldMwe, oldApplied, verified, neverRead, oldShortlistNewRead], today);
  assert.ok(next.startsWith('node scripts/verify_shortlist.js indeed:3 indeed:7 '), next);
  assert.match(next, /page last read more than 3 days ago/);
  assert.ok(next.endsWith(J.SHORTLIST_NEXT), next);
  for (const id of ['indeed:1', 'indeed:2', 'mwejobs:4', 'indeed:5', 'indeed:6', 'indeed:8']) assert.ok(!next.includes(id), id);
});

test('jobs.js status prints plain text; set prints a next hint', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-status-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  fs.writeFileSync(paths.jobs, JSON.stringify([job(1, 'shortlisted', { title: 'Cook', company: 'Diner' }), job(2, 'new')]));
  const preload = path.join(dir, 'preload.js');
  fs.writeFileSync(preload, `require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
    () => ({ id: 't', profile: { firstName: 'Pat', lastName: 'Lee' }, paths: ${JSON.stringify(paths)}, argv: process.argv.slice(2) });`);
  const run = (...args) => spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), ...args], { encoding: 'utf8' });
  const st = run('status');
  assert.equal(st.status, 0, st.stderr);
  assert.equal(st.stdout.trim(), 'Pat Lee: 1 job on the shortlist; next is Cook at Diner (MWEJobs).');
  const set = run('set', 'mwejobs:1', 'skipped', '--note', 'test');
  assert.equal(JSON.parse(set.stdout).next, 'node scripts/jobs.js next');
  const sl = run('shortlist', 'mwejobs:2');
  assert.equal(JSON.parse(sl.stdout).next, J.SHORTLIST_NEXT);
});
