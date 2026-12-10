const test = require('node:test');
const assert = require('node:assert/strict');
const { selectTargets, parseArgs } = require('../scripts/resolve_addresses');

const strict = { reachable: false, needsAddress: true, precision: null };
const feedJob = { jobId: 'lever:abc', board: 'lever', status: 'new' };
const browserJob = { jobId: 'indeed:111', board: 'indeed', nativeId: '111', status: 'new' };
const strictJob = { jobId: 'indeed:222', board: 'indeed', nativeId: '222', status: 'new', commute: strict };
const mweJob = { jobId: 'mwejobs:1', board: 'mwejobs', nativeId: '1', status: 'new' };
const jobs = [feedJob, browserJob, strictJob];
const ids = targets => targets.targets.map(j => j.jobId);
const textIds = r => r.fromText.map(j => j.jobId);

test('default scope excludes the feed job and includes browser and Strict_Rejection jobs', () => {
  const r = selectTargets(jobs);
  assert.deepEqual(ids(r), ['indeed:111', 'indeed:222']);
  assert.equal(r.skippedFeedJobs, 1);
  assert.deepEqual(r.fromText, []);
  assert.equal(r.skippedNoJobUrl, 0);
});

test('feed job is excluded under all and when named by id', () => {
  const all = selectTargets(jobs, { all: true });
  assert.deepEqual(ids(all), ['indeed:111', 'indeed:222']);
  assert.equal(all.skippedFeedJobs, 1);
  assert.deepEqual(all.fromText, []);
  assert.equal(all.skippedNoJobUrl, 0);
  const byId = selectTargets(jobs, { ids: ['lever:abc'] });
  assert.deepEqual(ids(byId), []);
  assert.equal(byId.skippedFeedJobs, 1);
  assert.deepEqual(byId.fromText, []);
  assert.equal(byId.skippedNoJobUrl, 0);
});

test('an address attempt no longer excludes a job without saved text', () => {
  const tried = { ...strictJob, addressResolved: false };
  assert.deepEqual(ids(selectTargets([tried])), ['indeed:222']);
});

test('a job with saved text is never a target; its address is read from the text', () => {
  const hasText = () => true;
  const fresh = { ...browserJob };
  const tried = { ...strictJob, addressResolved: false };
  const def = selectTargets([fresh, tried], { hasText });
  assert.deepEqual(ids(def), []);
  assert.deepEqual(textIds(def), ['indeed:111'], 'default scope: only while addressResolved is undefined');
  const all = selectTargets([fresh, tried], { all: true, hasText });
  assert.deepEqual(ids(all), []);
  assert.deepEqual(textIds(all), ['indeed:111', 'indeed:222']);
  const byId = selectTargets([fresh, tried], { ids: ['indeed:222'], hasText });
  assert.deepEqual(ids(byId), []);
  assert.deepEqual(textIds(byId), ['indeed:222']);
});

test('a board whose jobUrl() is null (MWEJobs) is skipped and counted in every scope', () => {
  for (const o of [{}, { all: true }, { ids: ['mwejobs:1'] }, { hasText: () => true }, { all: true, hasText: () => true }]) {
    const r = selectTargets([mweJob], o);
    assert.deepEqual(ids(r), [], JSON.stringify(o));
    assert.equal(r.skippedNoJobUrl, 1, JSON.stringify(o));
    assert.deepEqual(r.fromText, [], JSON.stringify(o));
  }
});

test('a job that redirected to another job is skipped and counted, except when named by id', () => {
  const moved = { ...browserJob, redirectedTo: 'indeed:999' };
  for (const o of [{}, { all: true }]) {
    const r = selectTargets([moved, strictJob], o);
    assert.deepEqual(ids(r), ['indeed:222'], JSON.stringify(o));
    assert.equal(r.skippedRedirected, 1, JSON.stringify(o));
  }
  const byId = selectTargets([moved], { ids: ['indeed:111'] });
  assert.deepEqual(ids(byId), ['indeed:111']);
  assert.equal(byId.skippedRedirected, 0);
});

test('explicit ids are visited in the order given; unknown and repeated ids are ignored', () => {
  const r = selectTargets(jobs, { ids: ['indeed:222', 'indeed:999', 'indeed:111', 'indeed:222'] });
  assert.deepEqual(ids(r), ['indeed:222', 'indeed:111']);
});

test('limit trims the targets and reports the rest; saved-text jobs are not limited', () => {
  const textJob = { ...browserJob, jobId: 'indeed:333', nativeId: '333' };
  const r = selectTargets([browserJob, strictJob, textJob], { limit: 1, hasText: j => j.jobId === 'indeed:333' });
  assert.deepEqual(ids(r), ['indeed:111']);
  assert.equal(r.overLimit, 1);
  assert.deepEqual(textIds(r), ['indeed:333']);
  assert.equal(selectTargets(jobs).overLimit, 0);
});

test('parseArgs: --board, --limit, --all and ids in order without repeats', () => {
  assert.deepEqual(parseArgs(['indeed:2', '--limit', '5', '--board', 'indeed', 'indeed:1', 'indeed:2']),
    { all: false, board: 'indeed', ids: ['indeed:2', 'indeed:1'], limit: 5 });
  const all = parseArgs(['--all']);
  assert.equal(all.all, true);
  assert.equal(all.limit, null);
  assert.equal(all.board, null);
  for (const bad of [['--limit', '0'], ['--limit', 'x'], ['--limit']]) assert.match(parseArgs(bad).error, /--limit/, bad.join(' '));
});
