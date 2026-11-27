const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../scripts/lib/jobstore');
const { localDate } = require('../scripts/lib/applicant');

/** A throwaway applicant jobs folder. */
function tmpPaths(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}
const board = id => ({ id, jobUrl: n => `https://${id}.example/job/${n}` });
const card = (nativeId, extra = {}) => ({ nativeId, title: 'Barista', company: 'Starbucks', location: 'Abingdon, MD', ...extra });
const log = p => S.readJson(p.applyLog, []);

test('addJobs tracks new cards once, with board-prefixed ids', t => {
  const p = tmpPaths(t);
  const r1 = S.addJobs(p, board('indeed'), [card('a1'), card('a2', { title: 'Shift Leader' }), { title: 'no id' }]);
  assert.deepEqual(r1.added.map(j => j.jobId), ['indeed:a1', 'indeed:a2']);
  const r2 = S.addJobs(p, board('indeed'), [card('a1'), card('a3', { title: 'Cook' })]);
  assert.deepEqual(r2.added.map(j => j.jobId), ['indeed:a3']);
  assert.equal(r2.total, 3);
  const j = S.loadJobs(p)[0];
  assert.deepEqual([j.status, j.board, j.nativeId, j.foundDate, j.url], ['new', 'indeed', 'a1', localDate(), 'https://indeed.example/job/a1']);
});

test('addJobs keeps extra card fields but never lets a card set reserved ones', t => {
  const p = tmpPaths(t);
  const [j] = S.addJobs(p, board('indeed'), [card('a1', { workplaceHint: 'hybrid', status: 'applied', jobId: 'x:1', followUps: [1] })]).added;
  assert.equal(j.workplaceHint, 'hybrid');
  assert.equal(j.status, 'new');
  assert.equal(j.jobId, 'indeed:a1');
  assert.equal(j.followUps, undefined);
});

test('addJobs flags the same title, company and city on another board', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const [twin] = S.addJobs(p, board('mwejobs'), [card('m1', { company: 'STARBUCKS', location: 'Abingdon, Maryland' })]).added;
  assert.equal(twin.possibleDuplicateOf, 'indeed:a1');
  const [other] = S.addJobs(p, board('mwejobs'), [card('m2', { location: 'Joppa, MD' })]).added;
  assert.equal(other.possibleDuplicateOf, undefined);
});

test('setStatus rejects unknown statuses and unknown jobs', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const jobs = S.loadJobs(p);
  assert.throws(() => S.setStatus(p, jobs, 'indeed:a1', 'aplied'), /Unknown status/);
  assert.throws(() => S.setStatus(p, jobs, 'indeed:nope', 'skipped'), /No job/);
});

test('setStatus updates every record with the jobId and logs the change', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const dup = { ...S.loadJobs(p)[0] };
  S.saveJobs(p, [...S.loadJobs(p), dup]); // duplicates can exist in jobs.json
  const jobs = S.loadJobs(p);
  const r = S.setStatus(p, jobs, 'indeed:a1', 'skipped', { note: 'too far' });
  assert.equal(r.from, 'new');
  assert.deepEqual(S.loadJobs(p).map(j => [j.status, j.statusNote]), [['skipped', 'too far'], ['skipped', 'too far']]);
  assert.deepEqual(log(p).map(e => [e.jobId, e.from, e.to, e.note]), [['indeed:a1', 'new', 'skipped', 'too far']]);
});

test('applying adds the board follow-ups once, and next serves them', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('mwejobs'), [card('m1')]);
  S.addJobs(p, board('indeed'), [card('a1', { title: 'Cook' })]);
  const jobs = S.loadJobs(p);
  S.setStatus(p, jobs, 'mwejobs:m1', 'applied');
  S.setStatus(p, jobs, 'mwejobs:m1', 'applied'); // a repeated set must not add a second follow-up
  S.setStatus(p, jobs, 'indeed:a1', 'applied');
  const m = S.loadJobs(p).find(j => j.jobId === 'mwejobs:m1');
  assert.equal(m.appliedDate, localDate());
  assert.deepEqual(m.followUps.map(f => [f.id, f.state]), [['mwe-record', 'pending']]);
  assert.deepEqual(S.loadJobs(p).find(j => j.jobId === 'indeed:a1').followUps, []);
  assert.deepEqual(S.pendingFollowUps(jobs).map(x => x.job.jobId), ['mwejobs:m1']);
});

test('setFollowUp validates its input and clears the pending follow-up', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('mwejobs'), [card('m1')]);
  const jobs = S.loadJobs(p);
  S.setStatus(p, jobs, 'mwejobs:m1', 'applied');
  assert.throws(() => S.setFollowUp(p, jobs, 'mwejobs:m1', 'mwe-record', 'finished'), /must be one of/);
  assert.throws(() => S.setFollowUp(p, jobs, 'mwejobs:m1', 'other', 'done'), /has no follow-up "other"/);
  S.setFollowUp(p, jobs, 'mwejobs:m1', 'mwe-record', 'done', 'recorded');
  assert.equal(S.pendingFollowUps(S.loadJobs(p)).length, 0);
  assert.equal(S.loadJobs(p)[0].followUps[0].note, 'recorded');
});

test('pendingFollowUps serves the oldest application first', () => {
  const fu = [{ id: 'x', state: 'pending' }];
  const jobs = [
    { jobId: 'b:2', appliedDate: '2026-02-01', followUps: fu },
    { jobId: 'b:1', appliedDate: '2026-01-01', followUps: fu },
    { jobId: 'b:3', appliedDate: '2026-01-15', followUps: [{ id: 'x', state: 'done' }] },
  ];
  assert.deepEqual(S.pendingFollowUps(jobs).map(x => x.job.jobId), ['b:1', 'b:2']);
});

test('activeTwins finds the same posting in play, unless the street addresses differ', () => {
  const base = { title: 'Barista', company: 'Starbucks', location: 'Abingdon, MD' };
  const jobs = [
    { ...base, jobId: 'indeed:a1', status: 'applied' },
    { ...base, jobId: 'mwejobs:m1', status: 'new' },
    { ...base, jobId: 'indeed:a2', status: 'shortlisted', resolvedAddress: '1 Main St, Abingdon, MD 21009' },
    { ...base, jobId: 'indeed:a3', status: 'skipped' },
  ];
  const mine = { ...base, jobId: 'mwejobs:m1', resolvedAddress: '9 Other Rd, Abingdon, MD 21009' };
  assert.deepEqual(S.activeTwins(jobs, mine).map(j => j.jobId), ['indeed:a1']);
  assert.deepEqual(S.activeTwins(jobs, { ...mine, resolvedAddress: undefined }).map(j => j.jobId), ['indeed:a1', 'indeed:a2']);
});

test('annotate validates fields, parses match scores and re-judges the commute', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const jobs = S.loadJobs(p);
  jobs[0].commute = { minutes: 50, transfers: 0, reachable: true };
  assert.throws(() => S.annotate(p, jobs, 'indeed:a1', { workplace: 'office' }), /workplace must be one of/);
  assert.throws(() => S.annotate(p, jobs, 'indeed:a1', { color: 'red' }), /Unknown annotation/);
  const cfg = { mode: 'TRANSIT', maxMinutes: { onsite: 40, hybrid: 60 } };
  const j = S.annotate(p, jobs, 'indeed:a1', { workplace: 'onsite', matchScore: '78%' }, cfg);
  assert.equal(j.matchScore, 78);
  assert.equal(j.commute.reachable, false);
  assert.match(j.commute.reason, /for onsite/);
});

test('setStatus rewrites only the status cell in the newest shortlist that lists the job', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const older = path.join(p.jobsDir, 'shortlist-2026-01-01.md');
  const newer = path.join(p.jobsDir, 'shortlist-2026-02-01.md');
  fs.writeFileSync(older, '| Status | Job |\n|---|---|\n| shortlisted | indeed:a1 |\n');
  fs.writeFileSync(newer, [
    '| Status | Job |', '|---|---|', '| shortlisted | Barista indeed:a1 |',
    '', '## Dropped', '| Reason | Job |', '|---|---|', '| too far | indeed:a1 |', '',
  ].join('\n'));
  const r = S.setStatus(p, S.loadJobs(p), 'indeed:a1', 'applied');
  assert.equal(r.shortlistFile, newer);
  const text = fs.readFileSync(newer, 'utf8');
  assert.ok(text.includes(`| applied ${localDate()} | Barista indeed:a1 |`), text);
  assert.ok(text.includes('| too far | indeed:a1 |'), text);
  assert.ok(fs.readFileSync(older, 'utf8').includes('| shortlisted | indeed:a1 |'));
  // The dated label is still a status cell. (An applied job can only be set applied
  // again, so the rewrite is seen through shortlistFile.)
  assert.equal(S.setStatus(p, S.loadJobs(p), 'indeed:a1', 'applied').shortlistFile, newer);
  assert.ok(fs.readFileSync(newer, 'utf8').includes(`| applied ${localDate()} | Barista indeed:a1 |`));
});

test('a dated status cell from a closed status is rewritten by the next status', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const file = path.join(p.jobsDir, 'shortlist-2026-02-01.md');
  fs.writeFileSync(file, '| Status | Job |\n|---|---|\n| shortlisted | Barista indeed:a1 |\n');
  S.setStatus(p, S.loadJobs(p), 'indeed:a1', 'skipped');
  assert.ok(fs.readFileSync(file, 'utf8').includes(`| skipped ${localDate()} | Barista indeed:a1 |`));
  S.setStatus(p, S.loadJobs(p), 'indeed:a1', 'applying:reached-ats');
  assert.ok(fs.readFileSync(file, 'utf8').includes('| applying:reached-ats | Barista indeed:a1 |'));
});

test('canMove: out of applied only to applied; submitted-unconfirmed only from form-filled and towards a result', () => {
  const refused = [
    ['applied', 'skipped'], ['applied', 'applying:form-filled'], ['applied', 'submitted-unconfirmed'], ['applied', 'shortlisted'],
    ['applied', 'failed-abandoned'], ['applied', 'expired'],
    ['new', 'submitted-unconfirmed'], ['shortlisted', 'submitted-unconfirmed'], ['applying:reached-ats', 'submitted-unconfirmed'],
    ['skipped', 'submitted-unconfirmed'],
    ['submitted-unconfirmed', 'skipped'], ['submitted-unconfirmed', 'shortlisted'], ['submitted-unconfirmed', 'expired'],
    ['submitted-unconfirmed', 'applying:reached-ats'], ['submitted-unconfirmed', 'new'],
  ];
  for (const [from, to] of refused) {
    const r = S.canMove(from, to);
    assert.equal(r.ok, false, `${from} -> ${to}`);
    assert.ok(r.reason, `${from} -> ${to} has a reason`);
  }
  const allowed = [
    ['applied', 'applied'], ['applying:form-filled', 'submitted-unconfirmed'], ['submitted-unconfirmed', 'submitted-unconfirmed'],
    ['submitted-unconfirmed', 'applied'], ['submitted-unconfirmed', 'applying:form-filled'], ['submitted-unconfirmed', 'failed-abandoned'],
    ['skipped', 'shortlisted'], ['new', 'applied'], ['failed-abandoned', 'shortlisted'], ['expired', 'shortlisted'],
    ['applying:form-filled', 'applied'], ['shortlisted', 'expired'], ['new', 'skipped'],
  ];
  for (const [from, to] of allowed) assert.equal(S.canMove(from, to).ok, true, `${from} -> ${to}`);
  assert.ok(S.STATUSES.indexOf('submitted-unconfirmed') === S.STATUSES.indexOf('applying:form-filled') + 1);
  assert.ok(!S.CLOSED.has('submitted-unconfirmed'));
});

test('setStatus refuses a forbidden move before changing anything', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1')]);
  const jobs = S.loadJobs(p);
  S.setStatus(p, jobs, 'indeed:a1', 'applied');
  const before = [fs.readFileSync(p.jobs, 'utf8'), fs.readFileSync(p.applyLog, 'utf8'), JSON.stringify(jobs)];
  assert.throws(() => S.setStatus(p, jobs, 'indeed:a1', 'skipped', { note: 'oops' }),
    /^Error: Can't move indeed:a1 from applied to skipped: the application was already sent/);
  assert.deepEqual([fs.readFileSync(p.jobs, 'utf8'), fs.readFileSync(p.applyLog, 'utf8'), JSON.stringify(jobs)], before);
  S.addJobs(p, board('indeed'), [card('a2', { title: 'Cook' })]);
  assert.throws(() => S.setStatus(p, S.loadJobs(p), 'indeed:a2', 'submitted-unconfirmed'), /from new to submitted-unconfirmed: submitted-unconfirmed is set just before clicking Submit/);
});

test('submitted-unconfirmed: set from form-filled, shown in the shortlist, settled to applied or back', t => {
  const p = tmpPaths(t);
  S.addJobs(p, board('indeed'), [card('a1'), card('a2', { title: 'Cook' })]);
  const file = path.join(p.jobsDir, 'shortlist-2026-02-01.md');
  fs.writeFileSync(file, '| Status | Job |\n|---|---|\n| shortlisted | Barista indeed:a1 |\n| shortlisted | Cook indeed:a2 |\n');
  let jobs = S.loadJobs(p);
  for (const id of ['indeed:a1', 'indeed:a2']) {
    S.setStatus(p, jobs, id, 'applying:form-filled');
    S.setStatus(p, jobs, id, 'submitted-unconfirmed');
  }
  assert.ok(fs.readFileSync(file, 'utf8').includes('| submitted-unconfirmed | Barista indeed:a1 |'));
  assert.throws(() => S.setStatus(p, jobs, 'indeed:a1', 'skipped'), /Submit may already have been sent/);
  S.setStatus(p, jobs, 'indeed:a1', 'applied', { method: 'indeed-easy-apply' });
  S.setStatus(p, jobs, 'indeed:a2', 'applying:form-filled', { note: 'applicant confirms it was not sent' });
  jobs = S.loadJobs(p);
  assert.deepEqual(jobs.map(j => j.status), ['applied', 'applying:form-filled']);
  assert.ok(fs.readFileSync(file, 'utf8').includes(`| applied ${localDate()} | Barista indeed:a1 |`));
});

test('activeTwins counts a submitted-unconfirmed job as in play', () => {
  const base = { title: 'Barista', company: 'Starbucks', location: 'Abingdon, MD' };
  const jobs = [{ ...base, jobId: 'indeed:a1', status: 'submitted-unconfirmed' }, { ...base, jobId: 'mwejobs:m1', status: 'new' }];
  assert.deepEqual(S.activeTwins(jobs, jobs[1]).map(j => j.jobId), ['indeed:a1']);
});

test('readJson tolerates a BOM and an empty file; writeJson leaves no temp file', t => {
  const p = tmpPaths(t);
  fs.writeFileSync(p.jobs, '\uFEFF[{"jobId":"x:1"}]');
  assert.deepEqual(S.readJson(p.jobs, []), [{ jobId: 'x:1' }]);
  fs.writeFileSync(p.jobs, '');
  assert.deepEqual(S.readJson(p.jobs, ['fallback']), ['fallback']);
  S.writeJson(p.jobs, [1]);
  assert.deepEqual(fs.readdirSync(p.jobsDir), ['jobs.json']);
});

test('normalizeUrl: lowercase host, no fragment, no utm_*, no trailing slash', () => {
  assert.equal(S.normalizeUrl('https://Jobs.Example.COM/apply/123/?utm_source=x&id=9&UTM_medium=y#top'), 'https://jobs.example.com/apply/123?id=9');
  assert.equal(S.normalizeUrl('https://jobs.example.com/apply/123'), 'https://jobs.example.com/apply/123');
  assert.equal(S.normalizeUrl('https://jobs.example.com/'), 'https://jobs.example.com');
  assert.equal(S.normalizeUrl('https://jobs.example.com/?utm_campaign=z'), 'https://jobs.example.com');
  assert.equal(S.normalizeUrl('https://jobs.example.com/Apply/123'), 'https://jobs.example.com/Apply/123', 'the path keeps its case');
  assert.equal(S.normalizeUrl('not a url/#x'), 'not a url');
  assert.equal(S.normalizeUrl(''), '');
});

test('findApplied matches an applied job by ATS URL first, then by posting URL', () => {
  const jobs = [
    { jobId: 'indeed:a1', status: 'applied', url: 'https://www.indeed.com/viewjob?jk=a1', ats: { url: 'https://acme.wd1.myworkdayjobs.com/job/123/apply' } },
    { jobId: 'indeed:a2', status: 'shortlisted', url: 'https://www.indeed.com/viewjob?jk=a2', ats: { url: 'https://acme.wd1.myworkdayjobs.com/job/456/apply' } },
    { jobId: 'mwejobs:m1', status: 'applied', url: 'https://mwejobs.maryland.gov/vosnet/jobdetails.aspx?enc=abc' },
  ];
  assert.deepEqual(S.findApplied(jobs, 'https://ACME.wd1.myworkdayjobs.com/job/123/apply/?utm_source=indeed#x'), { job: jobs[0], on: 'ats' });
  assert.deepEqual(S.findApplied(jobs, 'https://www.indeed.com/viewjob?jk=a1&utm_medium=email'), { job: jobs[0], on: 'posting' });
  assert.deepEqual(S.findApplied(jobs, 'https://mwejobs.maryland.gov/vosnet/jobdetails.aspx?enc=abc'), { job: jobs[2], on: 'posting' });
  assert.equal(S.findApplied(jobs, 'https://acme.wd1.myworkdayjobs.com/job/456/apply'), null, 'not applied yet');
  assert.equal(S.findApplied(jobs, 'https://www.indeed.com/viewjob?jk=a3'), null);
  assert.equal(S.findApplied(jobs, ''), null);
});
