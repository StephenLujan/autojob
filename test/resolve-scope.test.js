const test = require('node:test');
const assert = require('node:assert/strict');
const { selectTargets } = require('../scripts/resolve_addresses');

const strict = { reachable: false, needsAddress: true, precision: null };
const feedJob = { jobId: 'lever:abc', board: 'lever', status: 'new' };
const browserJob = { jobId: 'indeed:111', board: 'indeed', status: 'new' };
const strictJob = { jobId: 'indeed:222', board: 'indeed', status: 'new', commute: strict };
const jobs = [feedJob, browserJob, strictJob];
const ids = targets => targets.targets.map(j => j.jobId);

test('default scope excludes the feed job and includes browser and Strict_Rejection jobs', () => {
  const r = selectTargets(jobs);
  assert.deepEqual(ids(r), ['indeed:111', 'indeed:222']);
  assert.equal(r.skippedFeedJobs, 1);
});

test('feed job is excluded under all and when named by id', () => {
  const all = selectTargets(jobs, { all: true });
  assert.deepEqual(ids(all), ['indeed:111', 'indeed:222']);
  assert.equal(all.skippedFeedJobs, 1);
  const byId = selectTargets(jobs, { ids: ['lever:abc'] });
  assert.deepEqual(ids(byId), []);
  assert.equal(byId.skippedFeedJobs, 1);
});

test('Strict_Rejection job is excluded once addressResolved is set', () => {
  const resolved = { ...strictJob, addressResolved: false };
  assert.deepEqual(ids(selectTargets([resolved])), []);
});
