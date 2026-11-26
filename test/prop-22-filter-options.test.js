// Feature: posting-text-screening, Property 22: A filter receives only its own options
// Validates: Requirements 8.8, 8.9
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { screenJob, filterOptionsFor } = require('../scripts/lib/screening');

const ITERATIONS = 150;
const int = (n) => Math.floor(Math.random() * n);

function makePaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-prop22-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

function randomValue(depth = 0) {
  switch (int(depth > 1 ? 4 : 6)) {
    case 0: return int(1000);
    case 1: return Math.random() < 0.5;
    case 2: return 'v' + int(1000);
    case 3: return null;
    case 4: return Array.from({ length: int(4) }, () => randomValue(depth + 1));
    default: {
      const o = {};
      for (let k = int(4); k > 0; k--) o['k' + int(10)] = randomValue(depth + 1);
      return o;
    }
  }
}

function randomOptions() {
  const o = {};
  for (let k = int(4); k > 0; k--) o['opt' + int(10)] = randomValue();
  return o;
}

test('Property 22: each filter gets exactly its own options (or {}) and nothing else', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const paths = makePaths();
    try {
      const ids = Array.from({ length: 1 + int(4) }, (_, k) => `f${k}`);
      const filterOptions = {};
      for (const id of ids) if (Math.random() < 0.5) filterOptions[id] = randomOptions();
      // Options for filters that are not enabled must never leak into enabled ones.
      filterOptions.other = randomOptions();
      const profile = {
        name: 'Someone', email: 'a@b.c',
        search: Math.random() < 0.9 ? { filters: ids, filterOptions: Math.random() < 0.9 ? filterOptions : undefined } : undefined,
      };
      const expectedMap = profile.search && profile.search.filterOptions ? profile.search.filterOptions : {};

      const calls = {};
      const filters = ids.map(id => ({
        id, name: id,
        classify: (input) => { calls[id] = input; return { verdict: 'clear' }; },
      }));
      const job = { jobId: 'indeed:j' + i, title: 't', company: 'c', location: 'l', cardText: 'x', status: 'new' };
      screenJob(paths, [job], job, filters, filterOptionsFor(profile));

      for (const id of ids) {
        const input = calls[id];
        assert.ok(input, `filter ${id} was called`);
        assert.deepEqual(Object.keys(input).sort(), ['cardOnly', 'job', 'options', 'scannedText', 'truncated']);
        assert.deepEqual(input.options, expectedMap[id] !== undefined ? expectedMap[id] : {});
      }
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
