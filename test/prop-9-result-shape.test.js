// Feature: posting-text-screening, Property 9: Save and command output report consistent, correctly-shaped results
// Validates: Requirements 1.2, 2.3
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PT = require('../scripts/lib/postingtext');

const ITER = 150;
const ALPHABET = 'abcXYZ019 \n\t:/\\.-_é漢';
const rnd = n => Math.floor(Math.random() * n);
function randText(minLen, maxLen) {
  const chars = Array.from(ALPHABET);
  const len = minLen + rnd(maxLen - minLen + 1);
  let s = '';
  for (let i = 0; i < len; i++) s += chars[rnd(chars.length)];
  return s.trim() ? s : 'x' + s;
}
// Mix of short texts, texts around the cap, and texts well over it.
function genText() {
  const r = rnd(10);
  if (r < 6) return randText(1, 200);
  const base = randText(1, 50);
  const len = PT.SIZE_CAP + rnd(2000) - 1000; // spans both sides of the cap
  return base.repeat(Math.ceil(Math.max(len, 1) / base.length)).slice(0, Math.max(len, 1)) + 'x';
}
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop9-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  const jobId = `indeed:${Math.random().toString(16).slice(2)}`;
  return { dir, paths, jobs: [{ jobId, title: 'T' }], jobId };
}

function checkReport(report, { raw, prevHash, paths, jobs, jobId }) {
  const expectTrunc = raw.length > PT.SIZE_CAP;
  const expectStored = expectTrunc ? raw.slice(0, PT.SIZE_CAP) : raw;
  const onDisk = fs.readFileSync(PT.textPath(paths, jobId), 'utf8');
  assert.strictEqual(onDisk, expectStored);
  assert.strictEqual(report.length, onDisk.length);
  assert.strictEqual(report.truncated, expectTrunc);
  const hash = jobs.find(j => j.jobId === jobId).postingText.hash;
  assert.strictEqual(hash, PT.hashOf(onDisk));
  assert.strictEqual(report.changed, prevHash === undefined || prevHash !== hash);
}

test('Property 9: PostingText.save reports length, truncated, changed consistent with stored state', () => {
  for (let i = 0; i < ITER; i++) {
    const { dir, paths, jobs, jobId } = setup();
    try {
      let prevText = null;
      for (let k = 0; k < 3; k++) {
        // Sometimes resave the same text so changed=false is exercised.
        const raw = prevText !== null && rnd(3) === 0 ? prevText : genText();
        const prev = jobs[0].postingText;
        const prevHash = prev ? prev.hash : undefined;
        const r = PT.save(paths, jobs, jobId, raw, 'manual');
        assert.strictEqual(r.jobId, jobId);
        checkReport(r, { raw, prevHash, paths, jobs, jobId });
        prevText = raw;
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Property 9: runTextCommand output reports consistent, correctly-shaped results', () => {
  for (let i = 0; i < ITER; i++) {
    const { dir, paths, jobs, jobId } = setup();
    try {
      let prevText = null;
      for (let k = 0; k < 3; k++) {
        const raw = prevText !== null && rnd(3) === 0 ? prevText : genText();
        const prev = jobs[0].postingText;
        const prevHash = prev ? prev.hash : undefined;
        let out;
        if (rnd(2) === 0) {
          out = PT.runTextCommand(paths, jobs, [jobId], () => raw);
        } else {
          const f = path.join(dir, 'in.txt');
          fs.writeFileSync(f, raw);
          out = PT.runTextCommand(paths, jobs, [jobId, '--file', f]);
        }
        assert.strictEqual(out.exitCode, 0);
        assert.strictEqual(out.result.ok, true);
        assert.strictEqual(out.result.jobId, jobId);
        assert.deepStrictEqual(Object.keys(out.result).sort(), ['changed', 'jobId', 'length', 'ok', 'truncated']);
        checkReport(out.result, { raw, prevHash, paths, jobs, jobId });
        prevText = raw;
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Property 9: saveForPage summary (only when the helper exists)', { skip: typeof PT.saveForPage !== 'function' }, () => {
  const board = {
    id: 'indeed',
    nativeIdFromUrl: u => { const m = /[?&]jk=([^&]+)/.exec(u); return m ? m[1] : null; },
  };
  for (let i = 0; i < ITER; i++) {
    const { dir, paths, jobs } = setup();
    try {
      const native = Math.random().toString(16).slice(2);
      const jobId = `indeed:${native}`;
      jobs[0].jobId = jobId;
      const url = `https://www.indeed.com/viewjob?jk=${native}`;
      let prevHash;
      for (let k = 0; k < 2; k++) {
        const raw = genText();
        const s = PT.saveForPage(paths, jobs, board, url, raw);
        assert.strictEqual(s.saved, true);
        checkReport(s, { raw, prevHash, paths, jobs, jobId });
        prevHash = jobs[0].postingText.hash;
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
