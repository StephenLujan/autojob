// Feature: posting-text-screening, Property 10: `pw.js read` always returns its capped text and never mutates state on an unmapped page
// Validates: Requirements 1.3, 1.4, 1.5
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PT = require('../scripts/lib/postingtext');

const ITERATIONS = 150;
const ri = n => Math.floor(Math.random() * n);
const rstr = (n, alpha = 'abcdef0123456789') => Array.from({ length: n }, () => alpha[ri(alpha.length)]).join('');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop10-'));
  const jobsDir = path.join(dir, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const paths = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  return { dir, jobsDir, paths };
}

// Full snapshot of everything under dir (relative path -> hex content).
function snapshot(dir) {
  const out = {};
  (function walk(d) {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (fs.statSync(p).isDirectory()) { out[path.relative(dir, p) + '/'] = null; walk(p); }
      else out[path.relative(dir, p)] = fs.readFileSync(p).toString('hex');
    }
  })(dir);
  return out;
}

const board = {
  id: 'testboard',
  nativeIdFromUrl: url => { const m = /\/job\/([A-Za-z0-9]+)/.exec(url); return m ? m[1] : null; },
};

function randText() {
  const n = ri(4) === 0 ? 0 : 1 + ri(300);
  return rstr(n, 'abc xyz\n\t0123456789');
}

test('Property 10: unmapped pages return undefined and leave text dir and jobs.json unchanged', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const { dir, paths } = setup();
    try {
      const tracked = `${rstr(8)}`;
      const jobs = [{ jobId: `testboard:${tracked}`, title: 'T', status: 'new' }];
      fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
      if (ri(2)) fs.mkdirSync(path.join(paths.jobsDir, 'text'));
      const jobsBefore = JSON.stringify(jobs);
      const before = snapshot(dir);

      const other = rstr(9, 'ghijklmnop');
      const cases = [
        [null, `https://x.example/job/${tracked}`],                                        // no board
        [{ id: 'testboard' }, `https://x.example/job/${tracked}`],                          // no nativeIdFromUrl
        [{ id: 'testboard', nativeIdFromUrl: 'nope' }, `https://x.example/job/${tracked}`],  // not a function
        [board, `https://x.example/search?q=${rstr(5)}`],                                    // no id in URL
        [board, `https://x.example/job/${other}`],                                           // id not tracked
        [{ id: 'otherboard', nativeIdFromUrl: board.nativeIdFromUrl }, `https://x.example/job/${tracked}`], // wrong board
        [{ id: 'testboard', nativeIdFromUrl() { throw new Error('boom'); } }, 'https://x.example/job/1'],   // throwing board
      ];
      const [b, url] = cases[ri(cases.length)];
      const text = randText();
      const res = PT.saveForPage(paths, ri(5) === 0 ? [] : jobs, b, url, text);

      assert.strictEqual(res, undefined);
      assert.strictEqual(JSON.stringify(jobs), jobsBefore);
      assert.deepStrictEqual(snapshot(dir), before);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('Property 10: a failing save returns { saved:false, error } without throwing or writing metadata', () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const { dir, paths } = setup();
    try {
      const id = rstr(8);
      const jobs = [{ jobId: `testboard:${id}`, title: 'T', status: 'new' }];
      fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
      let text;
      if (ri(2)) {
        text = ri(2) ? '' : ' \n\t '.repeat(1 + ri(5)); // blank text -> save throws
      } else {
        text = 'real text ' + rstr(20);
        fs.writeFileSync(path.join(paths.jobsDir, 'text'), 'a file, not a dir'); // mkdir fails
      }
      const before = snapshot(dir);
      const res = PT.saveForPage(paths, jobs, board, `https://x.example/job/${id}`, text);

      assert.strictEqual(res.saved, false);
      assert.strictEqual(typeof res.error, 'string');
      assert.ok(res.error.length > 0);
      assert.deepStrictEqual(Object.keys(res).sort(), ['error', 'saved']);
      assert.strictEqual(jobs[0].postingText, undefined);
      assert.deepStrictEqual(snapshot(dir), before);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

// Requirement 1.4: no pure cap helper exists (the cap is an inline slice in
// pw.js), so check what is possible without a browser: saveForPage never
// shortens its input to the print cap (full text is saved up to SIZE_CAP), and
// pw.js still prints at most 6000 characters.
test('Property 10: print cap stays 6000 and is independent of what is saved', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'pw.js'), 'utf8');
  assert.match(src, /slice\(\s*0\s*,\s*6000\s*\)/);
  assert.ok(PT.SIZE_CAP > 6000);
  for (let i = 0; i < 100; i++) {
    const { dir, paths } = setup();
    try {
      const id = rstr(8);
      const jobs = [{ jobId: `testboard:${id}`, title: 'T', status: 'new' }];
      fs.writeFileSync(paths.jobs, JSON.stringify(jobs));
      const text = 'a' + rstr(6000 + ri(3000)); // longer than the print cap
      const res = PT.saveForPage(paths, jobs, board, `https://x.example/job/${id}`, text);
      assert.strictEqual(res.saved, true);
      assert.strictEqual(res.length, text.length);
      assert.strictEqual(res.truncated, false);
      assert.strictEqual(fs.readFileSync(PT.textPath(paths, `testboard:${id}`), 'utf8'), text);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
