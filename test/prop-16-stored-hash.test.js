// Feature: posting-text-screening, Property 16: Stored verdicts carry the correct scanned-text hash
// Validates: Requirements 7.5
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');
const { screenJob } = require('../scripts/lib/screening');

const ITERATIONS = 150;
const int = (n) => Math.floor(Math.random() * n);

function makePaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-prop16-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}

function randomText(minLen = 0) {
  const chars = 'abc XYZ\n:/\\é日本0123';
  let s = 'x'; // never whitespace-only
  for (let i = minLen + int(200); i > 0; i--) s += chars[int(chars.length)];
  return s;
}

// Stub filters returning each of the three verdicts, so the hash is checked for all of them.
function stubFilters(n, text) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const kind = int(3);
    out.push({
      id: `stub${k}`,
      name: `Stub ${k}`,
      classify: () => {
        if (kind === 0) return { verdict: 'clear' };
        if (kind === 1) return { verdict: 'unverified', evidence: [] };
        // flagged with a quote that may or may not verify (downgrade must keep the hash too)
        return { verdict: 'flagged', evidence: [{ quote: Math.random() < 0.5 ? text.slice(0, 1) : 'NOT-IN-TEXT-\u0001' }] };
      },
    });
  }
  return out;
}

test('Property 16: stored verdict hash equals the scanned text hash, or null for card-only input', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const paths = makePaths();
    try {
      const jobId = `indeed:h${i}:${int(1e6)}`;
      const sharing = 1 + int(3);
      const jobs = [];
      for (let k = 0; k < sharing; k++) jobs.push({ jobId, title: `Title ${k}`, company: 'Co', status: 'new', cardText: 'card' });
      jobs.push({ jobId: `mwejobs:other${i}`, title: 'Other', status: 'new' });
      const job = jobs[0];

      // Scenario: 0 no text, 1 trusted text (maybe over the cap), 2 text file corrupted (untrusted), 3 file deleted
      const scenario = int(4);
      let expected = null;
      if (scenario !== 0) {
        const raw = int(5) === 0 ? randomText(PostingText.SIZE_CAP) : randomText();
        PostingText.save(paths, jobs, jobId, raw, 'manual');
        const savedOnDisk = fs.readFileSync(PostingText.textPath(paths, jobId), 'utf8');
        expected = PostingText.hashOf(savedOnDisk);
        assert.equal(jobs[0].postingText.hash, expected);
        if (scenario === 2) {
          fs.writeFileSync(PostingText.textPath(paths, jobId), savedOnDisk + ' tampered');
          expected = null;
        } else if (scenario === 3) {
          fs.unlinkSync(PostingText.textPath(paths, jobId));
          expected = null;
        }
      }

      const filters = stubFilters(1 + int(4), 'x');
      // Pre-seed stale screen data on some records; it must be overwritten.
      if (Math.random() < 0.5) job.screen = { stub0: { verdict: 'clear', evidence: [], hash: 'stale' } };

      const stored = screenJob(paths, jobs, job, filters, () => ({}));

      for (const f of filters) {
        assert.equal(stored[f.id].hash, expected, `returned verdict hash for ${f.id}, scenario ${scenario}`);
        for (const j of jobs.filter(r => r.jobId === jobId)) {
          assert.equal(j.screen[f.id].hash, expected, `record hash for ${f.id}, scenario ${scenario}`);
        }
      }
      // Hash is a 64-char SHA-256 hex string when text was scanned, null otherwise.
      for (const f of filters) {
        const h = stored[f.id].hash;
        assert.ok(h === null ? expected === null : /^[0-9a-f]{64}$/.test(h));
      }
      // Unrelated jobs are not given screen data.
      assert.equal(jobs[jobs.length - 1].screen, undefined);
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
