// scripts/run_search.js: which steps run (planSteps) and the one-at-a-time runner
// (runSteps) with an injected runner, so no script or browser is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../scripts/run_search');

const full = {
  search: { employers: [{ type: 'greenhouse', slug: 'acme', company: 'Acme' }], filters: ['clearance'] },
  commute: { mode: 'TRANSIT' },
};
const KEY = { GOOGLE_MAPS_API_KEY: 'x' };
const names = plan => plan.steps.map(s => `${s.step}${s.skip ? '(skip)' : ''}`);

test('planSteps: all five in order, each a script with its arguments', () => {
  const plan = R.planSteps(full, KEY);
  assert.deepEqual(names(plan), ['feeds', 'screen', 'addresses', 'rescreen', 'commute']);
  assert.deepEqual(plan.steps.map(s => [s.script, s.args]), [
    ['fetch_feeds.js', []], ['screen_jobs.js', ['--skip']], ['resolve_addresses.js', []], ['screen_jobs.js', []], ['check_commute.js', []],
  ]);
  assert.ok(!plan.steps.find(s => s.step === 'rescreen').args.includes('--skip'), 'rescreen never skips');
  assert.ok(!plan.steps.some(s => s.args.includes('--all')), 'commute never runs --all');
});

test('planSteps skips steps that do not apply', () => {
  assert.deepEqual(names(R.planSteps({ search: {}, commute: { mode: 'TRANSIT' } }, KEY)), ['feeds(skip)', 'screen(skip)', 'addresses', 'rescreen(skip)', 'commute']);
  assert.deepEqual(names(R.planSteps({ ...full, commute: { mode: 'OFF' } }, KEY)), ['feeds', 'screen', 'addresses', 'rescreen', 'commute(skip)'], 'only the commute step depends on the commute mode: the visit saves the text later steps read');
  const noKey = R.planSteps(full, {});
  assert.deepEqual(names(noKey), ['feeds', 'screen', 'addresses', 'rescreen', 'commute(skip)']);
  assert.match(noKey.steps.find(s => s.step === 'commute').skip, /GOOGLE_MAPS_API_KEY/);
  assert.deepEqual(names(R.planSteps({}, {})), ['feeds(skip)', 'screen(skip)', 'addresses', 'rescreen(skip)', 'commute(skip)']);
});

test('planSteps --steps picks a subset, kept in the fixed order; unknown names are an error', () => {
  assert.deepEqual(names(R.planSteps(full, KEY, 'commute,screen')), ['screen', 'commute']);
  assert.match(R.planSteps(full, KEY, 'screen,crawl').error, /unknown: crawl/);
  assert.ok(R.planSteps(full, KEY, '').error);
});

test('runSteps runs one at a time and continues on exit 0', () => {
  const calls = [];
  const r = R.runSteps(R.planSteps(full, KEY).steps, s => { calls.push(s.step); return { status: 0, stdout: s.step === 'feeds' ? '{"ok":true,"totals":{"added":3,"alreadyTracked":2}}' : `line\n${s.step} done\n` }; });
  assert.deepEqual(calls, ['feeds', 'screen', 'addresses', 'rescreen', 'commute']);
  assert.equal(r.ok, true);
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.results.map(x => x.status), ['ok', 'ok', 'ok', 'ok', 'ok']);
  assert.equal(r.results[0].summary, 'added 3, alreadyTracked 2');
  assert.equal(r.results[1].summary, 'screen done');
});

test('runSteps lists the jobs the rescreen step flagged, without skipping them', () => {
  const stdout = '=== Clearance (clearance) ===\n  1 flagged, 0 unverified, 0 clear.\n  [flagged] Dev @ Acme | Laurel, MD | indeed:1 | "active TS/SCI"\n\n1 flagged job(s) still new; run with --skip to mark them skipped.\n\nNext: node scripts/jobs.js list --status new (mark obvious misfits skipped)\n';
  const steps = R.planSteps(full, KEY, 'rescreen').steps;
  const r = R.runSteps(steps, () => ({ status: 0, stdout }));
  const i = r.results.findIndex(x => x.step === 'rescreen');
  assert.deepEqual(r.results[i].flagged, ['clearance: Dev @ Acme | Laurel, MD | indeed:1 | "active TS/SCI"']);
  assert.match(r.results[i].summary, /not skipped/);
});

test('runSteps lists the screen step\'s flags left open (saved page text) apart from the jobs it skipped, and keeps the skip count', () => {
  const stdout = '=== Clearance (clearance) ===\n  2 flagged, 0 unverified, 0 clear.\n  [skipped] A @ X | Laurel, MD | indeed:1 | "TS/SCI"\n  [flagged] B @ Y | Laurel, MD | indeed:2 | "day one"\n\nSkipped 1 flagged job(s).\n\n1 job(s) flagged on saved page text stay new, also with --skip: indeed:2.\n';
  const r = R.runSteps(R.planSteps(full, KEY, 'screen').steps, () => ({ status: 0, stdout }));
  assert.deepEqual(r.results[0].flagged, ['clearance: B @ Y | Laurel, MD | indeed:2 | "day one"']);
  assert.deepEqual(r.results[0].skipped, ['clearance: A @ X | Laurel, MD | indeed:1 | "TS/SCI"']);
  assert.match(r.results[0].summary, /^Skipped 1 flagged job\(s\)\. 1 job\(s\) flagged on the full posting text; not skipped/);
});

test('runSteps: a screen step that only skipped keeps its "Skipped N" summary and lists the skipped jobs', () => {
  const stdout = '=== Clearance (clearance) ===\n  1 flagged, 0 unverified, 0 clear.\n  [skipped] A @ X | Laurel, MD | indeed:1 | "TS/SCI"\n\nSkipped 1 flagged job(s).\n\nNext: node scripts/jobs.js list --status new (mark obvious misfits skipped)\n';
  const r = R.runSteps(R.planSteps(full, KEY, 'screen').steps, () => ({ status: 0, stdout }));
  assert.deepEqual(r.results[0].flagged, []);
  assert.deepEqual(r.results[0].skipped, ['clearance: A @ X | Laurel, MD | indeed:1 | "TS/SCI"']);
  assert.equal(r.results[0].summary, 'Skipped 1 flagged job(s).');
});

test('flaggedLines: each [flagged] line under its filter id; other lines ignored', () => {
  const stdout = '=== Clearance (clearance) ===\n  2 flagged, 0 unverified, 0 clear.\n  [flagged] A @ X | Laurel, MD | indeed:1 | "TS/SCI"\n  [unverified] B @ Y | indeed:2\n=== Drug test (drug-test) ===\n  [flagged] C @ Z | Remote | indeed:3 | "drug screen"\nNext: node scripts/jobs.js list --status new\n';
  assert.deepEqual(R.flaggedLines(stdout), [
    'clearance: A @ X | Laurel, MD | indeed:1 | "TS/SCI"',
    'drug-test: C @ Z | Remote | indeed:3 | "drug screen"',
  ]);
  assert.deepEqual(R.flaggedLines(''), []);
});

test('runSteps stops at exit 3 and reports the step and its personMustDo', () => {
  const calls = [];
  const wall = '  ⚠ TestBoard anti-bot wall\n    TestBoard showed an anti-bot check. A person clears the check in the Chrome window.\n\n  Stopped TestBoard at an anti-bot wall; 2 job(s) left for a later run.\n';
  const r = R.runSteps(R.planSteps(full, KEY).steps, s => { calls.push(s.step); return s.step === 'addresses' ? { status: 3, stdout: wall } : { status: 0, stdout: '{}' }; });
  assert.deepEqual(calls, ['feeds', 'screen', 'addresses'], 'commute never ran');
  assert.equal(r.ok, false);
  assert.equal(r.exitCode, 3);
  assert.equal(r.stoppedAt, 'addresses');
  assert.match(r.personMustDo, /A person clears the check in the Chrome window/);
  assert.equal(r.results[2].status, 'stopped');
  const json = R.runSteps([{ step: 'feeds', script: 'x', args: [] }], () => ({ status: 3, stdout: '{"ok":false,"stop":"busy","error":"busy now","personMustDo":"Wait."}' }));
  assert.equal(json.personMustDo, 'Wait.');
});

test('runSteps stops at any other failure; skipped steps never call the runner', () => {
  const calls = [];
  const plan = R.planSteps({ search: {}, commute: { mode: 'TRANSIT' } }, KEY);
  const r = R.runSteps(plan.steps, s => { calls.push(s.step); return { status: 1, stdout: '', stderr: 'Cannot reach Chrome\nmore' }; });
  assert.deepEqual(calls, ['addresses']);
  assert.equal(r.exitCode, 1);
  assert.equal(r.stoppedAt, 'addresses');
  assert.deepEqual(r.results.map(x => x.status), ['skipped', 'skipped', 'failed']);
  assert.equal(r.results[2].summary, 'Cannot reach Chrome');
});
