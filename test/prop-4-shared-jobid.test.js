// Feature: posting-text-screening, Property 4: Metadata is applied to every record sharing a jobId
// Validates: Requirements 3.2
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');

const ITERATIONS = 150;
const int = (n) => Math.floor(Math.random() * n);
const SOURCES = ['pw-read', 'manual', 'feed'];

function makePaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-prop4-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

function randomText() {
  const chars = 'abc XYZ\n:/\\é日本0123';
  let s = 'x'; // never whitespace-only
  for (let i = int(200); i > 0; i--) s += chars[int(chars.length)];
  return s;
}

test('Property 4: save sets identical postingText on every record sharing a jobId', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const paths = makePaths();
    try {
      const target = `indeed:t${i}:${int(1e6)}`;
      const sharing = 1 + int(5);
      const others = int(4);
      const jobs = [];
      for (let k = 0; k < sharing + others; k++) {
        // Shuffle placement: sharing records are interleaved with unrelated ones.
        jobs.push({ jobId: k < sharing ? target : `mwejobs:o${i}-${k}`, title: `T${k}`, status: 'new' });
      }
      jobs.sort(() => Math.random() - 0.5);
      // Optionally pre-seed some sharing records with stale, differing metadata.
      for (const j of jobs) {
        if (j.jobId === target && Math.random() < 0.5) {
          j.postingText = { hash: 'stale', length: 1, source: 'feed', fetchedDate: '2000-01-01', truncated: false, textChangedDate: '2000-01-01' };
        }
      }
      const untouched = jobs.filter(j => j.jobId !== target).map(j => JSON.stringify(j));

      PostingText.save(paths, jobs, target, randomText(), SOURCES[int(3)]);
      // A second save (maybe with identical text) must also keep records uniform.
      if (Math.random() < 0.5) PostingText.save(paths, jobs, target, randomText(), SOURCES[int(3)]);

      const group = jobs.filter(j => j.jobId === target);
      assert.equal(group.length, sharing);
      assert.ok(group[0].postingText, 'postingText set');
      for (const j of group) assert.deepEqual(j.postingText, group[0].postingText);
      assert.deepEqual(jobs.filter(j => j.jobId !== target).map(j => JSON.stringify(j)), untouched);

      // Persisted copy agrees too.
      const onDisk = JSON.parse(fs.readFileSync(paths.jobs, 'utf8')).filter(j => j.jobId === target);
      assert.equal(onDisk.length, sharing);
      for (const j of onDisk) assert.deepEqual(j.postingText, group[0].postingText);
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
