// Feature: posting-text-screening, Property 3: Metadata update is governed by hash equality, not text equality
// Validates: Requirements 3.5, 3.6, 5.3, 5.4, 5.5
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PT = require('../scripts/lib/postingtext');

const RealDate = Date;
let fakeNow = null;
class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0 && fakeNow !== null) super(fakeNow);
    else super(...args);
  }
  static now() { return fakeNow !== null ? fakeNow : RealDate.now(); }
}
const setDay = day => { fakeNow = new RealDate(2025, 0, day, 12, 0, 0).getTime(); };
const dateStr = day => new RealDate(2025, 0, day, 12).toLocaleDateString('en-CA');

const ITER = 150;
const ALPHABET = 'abcXYZ019 \n\t:/\\.-_é漢😀';
function rnd(n) { return Math.floor(Math.random() * n); }
function randText(minLen, maxLen) {
  const chars = Array.from(ALPHABET);
  const len = minLen + rnd(maxLen - minLen + 1);
  let s = '';
  for (let i = 0; i < len; i++) s += chars[rnd(chars.length)];
  if (!s.trim()) s = 'x' + s;
  return s;
}

// Mirrors save(): cap at SIZE_CAP, dropping a trailing lone high surrogate.
function cap(t) {
  if (t.length <= PT.SIZE_CAP) return t;
  const c = t.slice(0, PT.SIZE_CAP);
  return /[\uD800-\uDBFF]$/.test(c) ? c.slice(0, -1) : c;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop3-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  const jobId = `indeed:${Math.random().toString(16).slice(2)}`;
  const jobs = [{ jobId, title: 'T' }];
  return { dir, paths, jobs, jobId };
}

test('Property 3: save outcome is gated by hash equality of the saved text', () => {
  global.Date = FakeDate;
  try {
    for (let i = 0; i < ITER; i++) {
      const { dir, paths, jobs, jobId } = setup();
      try {
        const file = PT.textPath(paths, jobId);
        const day1 = 1 + rnd(10);
        const day2 = day1 + 1 + rnd(10);

        // Initial save: textChangedDate is that save's date.
        const first = (i % 10 === 0) ? randText(PT.SIZE_CAP + 1, PT.SIZE_CAP + 50) : randText(1, 60);
        setDay(day1);
        const r1 = PT.save(paths, jobs, jobId, first, 'manual');
        assert.strictEqual(r1.changed, true);
        assert.strictEqual(jobs[0].postingText.textChangedDate, dateStr(day1));
        assert.strictEqual(jobs[0].postingText.fetchedDate, dateStr(day1));

        // Pin mtime in the past so a rewrite would be detectable.
        const pinned = new RealDate(2000, 0, 1);
        fs.utimesSync(file, pinned, pinned);
        const mtimeBefore = fs.statSync(file).mtimeMs;
        const bytesBefore = fs.readFileSync(file);
        const hashBefore = jobs[0].postingText.hash;

        // Choose the second text: equal-hash (identical, or differing only past the cap) or different.
        const mode = rnd(3);
        let second;
        if (mode === 0) {
          second = first;
        } else if (mode === 1 && first.length > PT.SIZE_CAP) {
          // Same first SIZE_CAP chars, different tail: text differs, saved hash equal.
          second = first.slice(0, PT.SIZE_CAP) + randText(1, 40);
          assert.notStrictEqual(second, first);
        } else {
          do { second = randText(1, 60); } while (PT.hashOf(cap(second)) === hashBefore);
        }
        const savedSecond = cap(second);
        const sameHash = PT.hashOf(savedSecond) === hashBefore;
        const changedDateBefore = jobs[0].postingText.textChangedDate;

        setDay(day2);
        const r2 = PT.save(paths, jobs, jobId, second, 'manual');
        const meta = jobs[0].postingText;

        assert.strictEqual(r2.changed, !sameHash);
        assert.strictEqual(meta.fetchedDate, dateStr(day2), 'fetchedDate always advances');
        if (sameHash) {
          assert.strictEqual(meta.textChangedDate, changedDateBefore);
          assert.strictEqual(meta.textChangedDate, dateStr(day1));
          assert.strictEqual(fs.statSync(file).mtimeMs, mtimeBefore, 'file not rewritten');
          assert.ok(fs.readFileSync(file).equals(bytesBefore));
          assert.strictEqual(meta.hash, hashBefore);
        } else {
          assert.strictEqual(meta.textChangedDate, dateStr(day2));
          assert.strictEqual(fs.readFileSync(file, 'utf8'), savedSecond);
          assert.strictEqual(meta.hash, PT.hashOf(savedSecond));
        }
        // Persisted metadata matches in-memory metadata.
        const onDisk = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
        assert.deepStrictEqual(onDisk[0].postingText, meta);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    global.Date = RealDate;
    fakeNow = null;
  }
});
