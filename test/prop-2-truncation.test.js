// Property 2: Save truncates deterministically and records the cap correctly.
// Validates: Requirements 3.3, 3.4, 4.1, 4.2, 4.3, 4.4
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PT = require('../scripts/lib/postingtext');
const { localDate } = require('../scripts/lib/applicant');

const ITERATIONS = 150;
const SOURCES = ['pw-read', 'manual', 'feed'];
const ALPHABET = 'abcXYZ019 \n\t.,:;-_/\\%é€日本語';  // BMP only, so UTF-8 file round-trips exactly

const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];

function randomText(len) {
  const chars = new Array(len);
  for (let i = 0; i < len; i++) chars[i] = ALPHABET[rnd(ALPHABET.length)];
  // Guarantee non-blank content so save() does not reject it.
  chars[0] = 'a';
  return chars.join('');
}

function randomLength() {
  const cap = PT.SIZE_CAP;
  switch (rnd(7)) {
    case 0: return 1 + rnd(50);
    case 1: return cap - 1;
    case 2: return cap;
    case 3: return cap + 1;
    case 4: return cap + 1 + rnd(5000);
    case 5: return 1 + rnd(cap);
    default: return cap + 1 + rnd(cap);
  }
}

test('Property 2: save truncates to SIZE_CAP and records truncated/hash/length from saved text', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prop2-'));
  const paths = { dir: root, jobsDir: path.join(root, 'jobs'), jobs: path.join(root, 'jobs', 'jobs.json') };
  try {
    for (let i = 0; i < ITERATIONS; i++) {
      const jobId = `board${rnd(3)}:id-${i}-${rnd(1e6)}/x\\y`;
      const jobs = [{ jobId, title: 't' }];
      const input = randomText(randomLength());
      const source = pick(SOURCES);

      const expectedTruncated = input.length > PT.SIZE_CAP;
      const expectedText = expectedTruncated ? input.slice(0, PT.SIZE_CAP) : input;

      const r = PT.save(paths, jobs, jobId, input, source);
      const label = `iter ${i}, input length ${input.length}`;

      // Stored file holds exactly the expected text (4.1).
      assert.equal(fs.readFileSync(PT.textPath(paths, jobId), 'utf8'), expectedText, label);

      const meta = jobs[0].postingText;
      assert.equal(meta.truncated, expectedTruncated, label);            // 4.2, 4.3
      assert.equal(meta.length, expectedText.length, label);             // 3.3, 4.4
      assert.ok(meta.length <= PT.SIZE_CAP, label);
      assert.equal(meta.hash, PT.hashOf(expectedText), label);           // 3.3, 4.4
      assert.equal(meta.source, source, label);                          // 3.4
      assert.equal(meta.fetchedDate, localDate(), label);                // 3.4

      // Returned summary agrees.
      assert.equal(r.length, expectedText.length, label);
      assert.equal(r.truncated, expectedTruncated, label);

      // Metadata persisted to jobs.json matches the in-memory record.
      const onDisk = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
      assert.deepEqual(onDisk[0].postingText, meta, label);

      // Determinism: saving the same input again yields the same stored text and hash.
      PT.save(paths, jobs, jobId, input, source);
      assert.equal(jobs[0].postingText.hash, PT.hashOf(expectedText), label);
      assert.equal(fs.readFileSync(PT.textPath(paths, jobId), 'utf8'), expectedText, label);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Property 2: save rejects a source outside pw-read/manual/feed, naming it', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prop2-src-'));
  const paths = { dir: root, jobsDir: path.join(root, 'jobs'), jobs: path.join(root, 'jobs', 'jobs.json') };
  try {
    for (let i = 0; i < 100; i++) {
      const bad = `bad-${rnd(1e9)}`;
      const jobs = [{ jobId: 'b:1' }];
      assert.throws(() => PT.save(paths, jobs, 'b:1', 'hello', bad), new RegExp(bad));
      assert.equal(jobs[0].postingText, undefined);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
