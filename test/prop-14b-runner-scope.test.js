// Feature: posting-text-screening, Property 14 (runner half): Scanned_Text scope matches text availability
// Validates: Requirements 8.1, 8.2
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PostingText = require('../scripts/lib/postingtext');
const Screening = require('../scripts/lib/screening');

const ITERATIONS = 150;
const int = (n) => Math.floor(Math.random() * n);
const SOURCES = ['pw-read', 'manual', 'feed'];

function makePaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-prop14b-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir);
  return { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
}
function randomString(min, max, alphabet) {
  let s = '';
  for (let n = min + int(max - min + 1); n > 0; n--) s += alphabet[int(alphabet.length)];
  return s;
}
const ALPHA = 'abcdefgh XYZ\n:/é日本0123.,-';
const randomText = () => 'x' + randomString(0, 300, ALPHA); // never whitespace-only
const optional = (s) => (Math.random() < 0.3 ? undefined : s);

function randomJob(i) {
  return {
    jobId: `indeed:p14-${i}-${int(1e6)}`,
    title: randomString(1, 30, ALPHA),
    company: optional(randomString(1, 20, ALPHA)),
    location: optional(randomString(1, 20, ALPHA)),
    cardText: optional(randomString(1, 80, ALPHA)),
    status: 'new',
  };
}
function stubFilters() {
  const calls = [];
  const make = (id) => ({ id, name: id, classify: (input) => { calls.push({ id, input }); return { verdict: 'clear', evidence: [] }; } });
  return { filters: [make('stub-a'), make('stub-b')], calls };
}

test('Property 14 (runner): stored text gives title + full text, cardOnly false', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const paths = makePaths();
    try {
      const job = randomJob(i);
      const jobs = [job, { ...randomJob(i + 100000), status: 'new' }];
      const text = randomText();
      PostingText.save(paths, jobs, job.jobId, text, SOURCES[int(3)]);

      const input = Screening.scannedInputFor(paths, jobs, job);
      assert.equal(input.scannedText, `${job.title}\n${text}`);
      assert.equal(input.cardOnly, false);
      assert.equal(input.truncated, false);

      const { filters, calls } = stubFilters();
      Screening.screenJob(paths, jobs, job, filters, () => ({}));
      assert.equal(calls.length, filters.length);
      for (const c of calls) {
        assert.equal(c.input.scannedText, `${job.title}\n${text}`);
        assert.equal(c.input.cardOnly, false);
      }
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});

test('Property 14 (runner): no stored text gives Card_Text, cardOnly true', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const paths = makePaths();
    try {
      const job = randomJob(i);
      const jobs = [job];
      const expected = [job.title, job.company, job.location, job.cardText].filter(Boolean).join(' | ');
      // Variant: metadata present but file missing must also read as no text.
      if (Math.random() < 0.5) {
        PostingText.save(paths, jobs, job.jobId, randomText(), 'manual');
        fs.rmSync(path.join(paths.jobsDir, 'text'), { recursive: true, force: true });
      }

      const input = Screening.scannedInputFor(paths, jobs, job);
      assert.equal(input.scannedText, expected);
      assert.equal(input.cardOnly, true);

      const { filters, calls } = stubFilters();
      Screening.screenJob(paths, jobs, job, filters, () => ({}));
      assert.equal(calls.length, filters.length);
      for (const c of calls) {
        assert.equal(c.input.scannedText, expected);
        assert.equal(c.input.cardOnly, true);
      }
    } finally {
      fs.rmSync(paths.dir, { recursive: true, force: true });
    }
  }
});
