// jobs.js set / annotate with --ats-url: the URL sets ats.type, the output names the
// doc to read, a conflicting --ats-type is refused, and an unfamiliar site gets a check
// until --site-confirmed yes. Runs jobs.js with a preload that points the applicant
// context at a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');

function setup(t, jobs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-ats-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
  const preload = path.join(dir, 'preload.js');
  fs.writeFileSync(preload, `
    require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
      () => ({ id: 't', profile: {}, paths: ${JSON.stringify(paths)}, argv: process.argv.slice(2) });
  `);
  const run = (...args) => {
    const r = spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), ...args], { encoding: 'utf8' });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch {}
    return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
  };
  const load = () => JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
  return { run, load };
}

const job = (id, extra = {}) => ({ jobId: id, board: 'mwejobs', nativeId: id.split(':')[1], title: 'Analyst', company: 'Acme', status: 'shortlisted', ...extra });

test('set --ats-url detects the ATS and prints the doc to read', t => {
  const { run, load } = setup(t, [job('mwejobs:1')]);
  const r = run('set', 'mwejobs:1', 'applying:reached-ats', '--ats-url', 'https://careers-acme.icims.com/jobs/1/analyst/job', '--req-id', 'R9');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.read, '.kiro/steering/ats-icims.md');
  assert.equal(r.json.check, undefined);
  const saved = load()[0];
  assert.deepEqual(saved.ats, { url: 'https://careers-acme.icims.com/jobs/1/analyst/job', type: 'iCIMS', unfamiliar: false, reqId: 'R9' });
  assert.equal(saved.status, 'applying:reached-ats');
});

test('set refuses a conflicting --ats-type and leaves the job alone', t => {
  const { run, load } = setup(t, [job('mwejobs:1')]);
  const r = run('set', 'mwejobs:1', 'applying:reached-ats', '--ats-type', 'Workday', '--ats-url', 'https://jobs.lever.co/acme/1');
  assert.equal(r.status, 1);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.error, 'The URL is a Lever site; leave --ats-type out.');
  assert.equal(load()[0].status, 'shortlisted');
});

test('an unfamiliar site gets a check until annotate --site-confirmed yes', t => {
  const { run, load } = setup(t, [job('mwejobs:2')]);
  const url = 'https://jobs.acme-careers.example/apply/77';
  const r = run('set', 'mwejobs:2', 'applying:reached-ats', '--ats-url', url);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.read, '.kiro/steering/ats-unknown.md');
  assert.match(r.json.check, /^Unfamiliar application site jobs\.acme-careers\.example\. Before typing identity data, confirm with the applicant that this is Acme's real application site, then run jobs\.js annotate mwejobs:2 --site-confirmed yes\.$/);
  assert.equal(load()[0].ats.unfamiliar, true);
  const a = run('annotate', 'mwejobs:2', '--site-confirmed', 'yes');
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.equal(load()[0].siteConfirmed, 'yes');
  const again = run('annotate', 'mwejobs:2', '--ats-url', url);
  assert.equal(again.json.check, undefined, 'no check once confirmed');
  const bad = run('annotate', 'mwejobs:2', '--site-confirmed', 'maybe');
  assert.equal(bad.status, 1);
  assert.match(bad.json.error, /siteConfirmed must be one of: yes/);
});

test('--ats-type naming a URL-detectable ATS on another host keeps the unfamiliar-site check', t => {
  const { run, load } = setup(t, [job('mwejobs:4')]);
  const r = run('set', 'mwejobs:4', 'applying:reached-ats', '--ats-url', 'https://jobs.acme-careers.example/apply/9', '--ats-type', 'Workday');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.read, '.kiro/steering/ats-workday.md');
  assert.match(r.json.check, /^Unfamiliar application site jobs\.acme-careers\.example: the host is not a known Workday site\. Before typing identity data/);
  assert.deepEqual(load()[0].ats, { url: 'https://jobs.acme-careers.example/apply/9', type: 'Workday', unfamiliar: true });
});

test('annotate --ats-url on a board host names the board doc', t => {
  const { run } = setup(t, [job('indeed:3', { board: 'indeed' })]);
  const r = run('annotate', 'indeed:3', '--ats-url', 'https://smartapply.indeed.com/beta/indeedapply/form');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.json.read, '.kiro/steering/board-indeed.md');
  assert.equal(r.json.set.ats.type, 'Indeed');
});
