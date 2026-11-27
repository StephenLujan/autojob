// scripts/lib/ats.js: the ATS (and the one steering doc) for an application URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Ats = require('../scripts/lib/ats');
const Boards = require('../scripts/lib/boards');
const ROOT = path.resolve(__dirname, '..');

// Every row of the URL table that headed the old ats-playbooks.md, plus the extra hosts.
const CASES = {
  workday: ['https://acme.wd5.myworkdayjobs.com/en-US/External/job/Baltimore/Analyst_R123', 'https://acme.wd1.myworkdayjobs.com/careers',
    'https://wd3.myworkdaysite.com/recruiting/acme/External', 'https://acme.wd12.myworkday.com/acme/d/inst/1'],
  icims: ['https://careers-acme.icims.com/jobs/1234/analyst/job', 'https://uscareers-acme.icims.com/jobs/search'],
  lever: ['https://jobs.lever.co/acme/0a1b2c3d', 'https://jobs.eu.lever.co/acme/0a1b2c3d/apply'],
  eightfold: ['https://hiring.jhu.edu/careers?pid=123', 'https://acme.eightfold.ai/careers/job/1'],
  jobaps: ['https://www.jobapscloud.com/MD/sup/bulpreview.asp?R1=26&R2=001234&R3=01'],
  greenhouse: ['https://job-boards.greenhouse.io/acme/jobs/123', 'https://boards.greenhouse.io/acme/jobs/123',
    'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1', 'https://careers.acme.com/open-roles?gh_jid=4567'],
  talemetry: ['https://carefirst.ttcportals.com/jobs/123-analyst', 'https://apply.talemetry.com/carefirst/123'],
  paylocity: ['https://recruiting.paylocity.com/recruiting/jobs/Details/123/Acme/Analyst'],
  smartrecruiters: ['https://jobs.smartrecruiters.com/Acme/7434-analyst', 'https://careers.smartrecruiters.com/Acme'],
  pinpoint: ['https://acme.pinpointhq.com/en/postings/1a2b'],
};

test('every URL pattern of the old table maps to its ATS id and ats-<id>.md', () => {
  for (const [id, urls] of Object.entries(CASES)) {
    for (const url of urls) {
      const r = Ats.forUrl(url);
      assert.equal(r.id, id, url);
      assert.equal(r.doc, `.kiro/steering/ats-${id}.md`, url);
      assert.equal(r.unfamiliar, false, url);
    }
  }
});

test('Ashby is detected but uses ats-unknown.md', () => {
  assert.deepEqual(Ats.forUrl('https://jobs.ashbyhq.com/acme/123/application'),
    { id: 'ashby', type: 'Ashby', doc: '.kiro/steering/ats-unknown.md', unfamiliar: false });
});

test('a job board host maps to that board\'s own doc', () => {
  const indeed = Ats.forUrl('https://smartapply.indeed.com/beta/indeedapply/form/review-module');
  assert.equal(indeed.id, 'indeed');
  assert.equal(indeed.doc, '.kiro/steering/board-indeed.md');
  assert.equal(indeed.unfamiliar, false);
  assert.equal(Ats.forUrl('https://mwejobs.maryland.gov/vosnet/jobbanks/jobdetails.aspx?enc=x').doc, '.kiro/steering/board-mwejobs.md');
});

test('an unknown site is ats-unknown.md and unfamiliar; look-alike hosts are not fooled', () => {
  for (const url of ['https://careers.acme.com/apply/123', 'https://myworkdayjobs.com.evil.example/x',
    'https://evil.example/?next=jobs.lever.co', 'not a url', 'javascript:alert(1)']) {
    const r = Ats.forUrl(url);
    assert.equal(r.id, 'unknown', url);
    assert.equal(r.doc, '.kiro/steering/ats-unknown.md', url);
    assert.equal(r.unfamiliar, true, url);
  }
});

test('Phenom is known only by type; docFor names each type\'s doc', () => {
  assert.equal(Ats.docFor('Phenom'), '.kiro/steering/ats-phenom.md');
  assert.equal(Ats.docFor('workday'), '.kiro/steering/ats-workday.md');
  assert.equal(Ats.docFor('iCIMS'), '.kiro/steering/ats-icims.md');
  assert.equal(Ats.docFor('Ashby'), '.kiro/steering/ats-unknown.md');
  assert.equal(Ats.docFor('indeed'), '.kiro/steering/board-indeed.md');
  assert.equal(Ats.docFor('Taleo'), null);
  assert.equal(Ats.docFor(''), null);
});

test('every doc forUrl or docFor can name exists, and every ats-*.md is manual', () => {
  const docs = [...Ats.allDocs(), ...Boards.browserBoards().map(b => `.kiro/steering/board-${b.id}.md`)];
  for (const d of docs) assert.ok(fs.existsSync(path.join(ROOT, d)), d);
  const files = fs.readdirSync(path.join(ROOT, '.kiro/steering')).filter(f => /^ats-.*\.md$/.test(f));
  assert.equal(files.length, 12, files.join(', '));
  for (const f of files) assert.match(fs.readFileSync(path.join(ROOT, '.kiro/steering', f), 'utf8'), /^---\ninclusion: manual\n---\n/, f);
  assert.ok(!fs.existsSync(path.join(ROOT, '.kiro/steering/ats-playbooks.md')));
});

test('fromFlags: the URL sets the type; a conflicting --ats-type is an error', () => {
  const url = 'https://acme.wd5.myworkdayjobs.com/x';
  assert.deepEqual(Ats.fromFlags({ url }), { ats: { url, type: 'Workday', unfamiliar: false }, read: '.kiro/steering/ats-workday.md' });
  assert.equal(Ats.fromFlags({ url, type: 'workday' }).ats.type, 'Workday');
  assert.deepEqual(Ats.fromFlags({ url, type: 'iCIMS' }), { error: 'The URL is a Workday site; leave --ats-type out.' });
  assert.deepEqual(Ats.fromFlags({ type: 'Phenom', reqId: 'R1' }), { ats: { type: 'Phenom', reqId: 'R1' }, read: '.kiro/steering/ats-phenom.md' });
  assert.deepEqual(Ats.fromFlags({}), {});
});

test('fromFlags: an undetected URL takes the given type; no doc means unfamiliar with a check', () => {
  const job = { jobId: 'mwejobs:1', company: 'Acme' };
  const phenom = Ats.fromFlags({ url: 'https://careers.acme.com/us/en/apply?jobSeqNo=1', type: 'Phenom' }, job);
  assert.equal(phenom.ats.unfamiliar, false);
  assert.equal(phenom.read, '.kiro/steering/ats-phenom.md');
  assert.equal(phenom.check, undefined);
  const taleo = Ats.fromFlags({ url: 'https://acme.taleo.net/careersection/2/jobapply.ftl', type: 'Taleo' }, job);
  assert.equal(taleo.ats.type, 'Taleo');
  assert.equal(taleo.ats.unfamiliar, true);
  assert.equal(taleo.read, '.kiro/steering/ats-unknown.md');
  assert.equal(taleo.check, 'Unfamiliar application site acme.taleo.net. Before typing identity data, confirm with the applicant that this is Acme\'s real application site, then run jobs.js annotate mwejobs:1 --site-confirmed yes.');
  // A URL-detectable type on a host that didn't match it stays unfamiliar, with a check that says so.
  const fakeWd = Ats.fromFlags({ url: 'https://jobs.acme-careers.net/apply/1', type: 'Workday' }, job);
  assert.equal(fakeWd.ats.type, 'Workday');
  assert.equal(fakeWd.ats.unfamiliar, true);
  assert.equal(fakeWd.read, '.kiro/steering/ats-workday.md');
  assert.equal(fakeWd.check, 'Unfamiliar application site jobs.acme-careers.net: the host is not a known Workday site. Before typing identity data, confirm with the applicant that this is Acme\'s real application site, then run jobs.js annotate mwejobs:1 --site-confirmed yes.');
  assert.equal(Ats.fromFlags({ url: 'https://jobs.acme-careers.net/apply/1', type: 'indeed' }, job).ats.unfamiliar, true, 'a board type on another host');
  assert.equal(Ats.fromFlags({ url: 'https://jobs.acme-careers.net/apply/1', type: 'Workday' }, { ...job, siteConfirmed: 'yes' }).check, undefined);
  const none = Ats.fromFlags({ url: 'https://acme.example/apply' }, job);
  assert.equal(none.ats.unfamiliar, true);
  assert.equal(none.ats.type, undefined);
  assert.ok(none.check);
  assert.equal(Ats.fromFlags({ url: 'https://acme.example/apply' }, { ...job, siteConfirmed: 'yes' }).check, undefined);
});
