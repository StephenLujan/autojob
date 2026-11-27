// Unit tests for commuteBadge, commuteStats and `jobs.js list --reachable`
// (employer-ats-feeds task 4.8; requirements 6.9, 6.11, 13.12-13.14).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { commuteBadge, commuteStats } = require('../scripts/jobs.js');

const ROOT = path.resolve(__dirname, '..');

const street = { reachable: true, minutes: 25, transfers: 0, precision: 'street' };
const zip = { reachable: true, minutes: 30, transfers: 1, precision: 'zip-centroid' };
const city = { reachable: true, minutes: 40, transfers: 2, precision: 'city-centroid' };
const strict = { reachable: false, needsAddress: true, precision: null, reason: 'No street address' };
const provisional = { reachable: null, needsAddress: true, precision: 'city-centroid', reason: 'Provisional: 80 min estimate' };
const unreachable = { reachable: false, precision: 'street', reason: 'Over 60 min' };
const errored = { reachable: null, precision: 'street', reason: 'ZERO_RESULTS' };

test('commuteBadge: unchecked job', () => {
  assert.strictEqual(commuteBadge({}), 'commute:unchecked');
});

test('commuteBadge: reachable by precision', () => {
  assert.strictEqual(commuteBadge({ commute: street }), '25min');
  assert.strictEqual(commuteBadge({ commute: zip }), '30min/1t(zip!)');
  assert.strictEqual(commuteBadge({ commute: city }), '40min/2t(city!)');
});

test('commuteBadge: Strict_Rejection, unreachable, Provisional and error', () => {
  assert.strictEqual(commuteBadge({ commute: strict }), 'no street address');
  assert.strictEqual(commuteBadge({ commute: unreachable }), 'X Over 60 min');
  assert.strictEqual(commuteBadge({ commute: provisional }), '? Provisional: 80 min estimate');
  assert.strictEqual(commuteBadge({ commute: errored }), '? ZERO_RESULTS');
  assert.strictEqual(commuteBadge({ commute: { reachable: null } }), '? error');
});

test('commuteStats counts each outcome, with noStreetAddress and reachableCityOnly separate', () => {
  const jobs = [
    {}, { commute: street }, { commute: street }, { commute: zip }, { commute: city },
    { commute: strict }, { commute: strict }, { commute: unreachable },
    { commute: provisional }, { commute: errored },
  ];
  assert.deepStrictEqual(commuteStats(jobs), {
    reachableStreet: 2, reachableCityOnly: 1, reachableZipOnly: 1,
    unreachable: 1, unchecked: 1, error: 2, noStreetAddress: 2,
  });
});

test('list --reachable excludes Provisional_Records and Strict_Rejections', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-commute-'));
  try {
    const mk = (id, commute) => ({ jobId: `x:${id}`, board: 'x', nativeId: id, title: `T${id}`, company: 'C', location: 'L', status: 'new', commute });
    const file = path.join(dir, 'jobs.json');
    fs.writeFileSync(file, JSON.stringify([
      mk('street', street), mk('city', city), mk('strict', strict),
      mk('prov', provisional), mk('unr', unreachable), mk('none', undefined),
    ]));
    const preload = path.join(dir, 'preload.js');
    fs.writeFileSync(preload, `
      const fs = require('fs');
      require(${JSON.stringify(path.join(ROOT, 'scripts/lib/context.js'))}).getContext =
        () => ({ id: 't', paths: {}, argv: process.argv.slice(2) });
      require(${JSON.stringify(path.join(ROOT, 'scripts/lib/jobstore.js'))}).loadJobs =
        () => JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
    `);
    const r = spawnSync(process.execPath, ['--require', preload, path.join(ROOT, 'scripts/jobs.js'), 'list', '--reachable'],
      { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /x:street/);
    assert.match(r.stdout, /x:city/);
    for (const id of ['strict', 'prov', 'unr', 'none']) assert.doesNotMatch(r.stdout, new RegExp(`x:${id}\\b`));
    assert.match(r.stdout, /2 job\(s\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
