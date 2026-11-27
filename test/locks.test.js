// Lock files (scripts/lib/locks.js) and the jobs.json write lock in jobstore.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const Locks = require('../scripts/lib/locks');
const S = require('../scripts/lib/jobstore');

const LOCKS = path.resolve(__dirname, '..', 'scripts', 'lib', 'locks.js');

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autojob-locks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A live process that isn't this one: a node child that sleeps. */
function liveChild(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},5000)'], { stdio: 'ignore' });
  t.after(() => { try { child.kill(); } catch {} });
  return child;
}

/** A pid that has exited. */
function deadPid() {
  return spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout * 1;
}

const writeHolder = (file, pid, script = 'other.js') =>
  fs.writeFileSync(file, JSON.stringify({ pid, script, since: new Date().toISOString() }));

test('acquire writes this pid and release removes the file', t => {
  const file = path.join(tmpDir(t), 'sub', 'x.lock');
  const r = Locks.acquire(file);
  assert.equal(r.reentrant, false);
  const h = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(h.pid, process.pid);
  assert.ok(h.script && h.since);
  Locks.release(file);
  assert.equal(fs.existsSync(file), false);
});

test('the own pid is re-entrant', t => {
  const file = path.join(tmpDir(t), 'x.lock');
  Locks.acquire(file);
  assert.equal(Locks.acquire(file).reentrant, true);
  assert.equal(Locks.heldByOther(file), null);
  Locks.release(file);
});

test('a lock left by an exited process is replaced', t => {
  const file = path.join(tmpDir(t), 'x.lock');
  writeHolder(file, deadPid());
  assert.equal(Locks.heldByOther(file), null);
  assert.equal(Locks.acquire(file).reentrant, false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
  Locks.release(file);
});

test('an unreadable old lock file is replaced; a fresh empty one counts as held', t => {
  const file = path.join(tmpDir(t), 'x.lock');
  fs.writeFileSync(file, '');
  assert.ok(Locks.heldByOther(file), 'a brand-new empty file is still being written');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(file, old, old);
  assert.equal(Locks.heldByOther(file), null);
  Locks.acquire(file);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
  Locks.release(file);
});

test('a live holder makes acquire throw LockBusyError, after waitMs', t => {
  const file = path.join(tmpDir(t), 'x.lock');
  const child = liveChild(t);
  writeHolder(file, child.pid, 'resolve_addresses.js');
  assert.throws(() => Locks.acquire(file), e => e instanceof Locks.LockBusyError && e.holder.pid === child.pid && e.holder.script === 'resolve_addresses.js');
  const t0 = Date.now();
  assert.throws(() => Locks.acquire(file, { waitMs: 300 }), Locks.LockBusyError);
  assert.ok(Date.now() - t0 >= 280, 'waited before giving up');
  assert.equal(Locks.heldByOther(file).pid, child.pid);
  Locks.release(file); // not ours: left alone
  assert.ok(fs.existsSync(file));
});

test('saveJobs refuses while another live process holds the jobs.json lock', t => {
  const dir = tmpDir(t);
  const jobsDir = path.join(dir, 'jobs');
  const p = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  S.saveJobs(p, [{ jobId: 'x:1' }]); // no lock: fine
  const child = liveChild(t);
  writeHolder(path.join(jobsDir, 'jobs.json.lock'), child.pid, 'fetch_feeds.js');
  assert.throws(() => S.saveJobs(p, []), /jobs\.json is being written by fetch_feeds\.js \(pid \d+\)\. Run one jobs\.json writer at a time\./);
  assert.deepEqual(S.loadJobs(p), [{ jobId: 'x:1' }]);
  assert.throws(() => S.holdJobsLock(p, { waitMs: 0 }), e => e instanceof Locks.LockBusyError && /being written by fetch_feeds\.js/.test(e.message));
});

test('holdJobsLock lets this process write, and withJobsLock releases afterwards', t => {
  const dir = tmpDir(t);
  const jobsDir = path.join(dir, 'jobs');
  const p = { dir, jobsDir, jobs: path.join(jobsDir, 'jobs.json'), applyLog: path.join(jobsDir, 'apply_log.json') };
  const lock = path.join(jobsDir, 'jobs.json.lock');
  S.withJobsLock(p, () => { assert.ok(fs.existsSync(lock)); S.saveJobs(p, [{ jobId: 'x:2' }]); });
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(S.loadJobs(p), [{ jobId: 'x:2' }]);
});

test('hold releases the lock when the process exits, and on SIGTERM', async t => {
  const dir = tmpDir(t);
  const a = path.join(dir, 'a.lock');
  const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(LOCKS)}).hold(${JSON.stringify(a)}); process.exit(0);`]);
  assert.equal(r.status, 0);
  assert.equal(fs.existsSync(a), false);
  const b = path.join(dir, 'b.lock');
  const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(LOCKS)}).hold(${JSON.stringify(b)}); console.log('held'); setTimeout(()=>{},10000);`], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise(resolve => child.stdout.once('data', resolve));
  assert.equal(JSON.parse(fs.readFileSync(b, 'utf8')).pid, child.pid);
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  const res = await exited;
  if (process.platform !== 'win32') assert.equal(res.code, 143);
  if (process.platform !== 'win32') assert.equal(fs.existsSync(b), false);
});

test('holdCdp returns a busy stop naming the other script', t => {
  const dir = tmpDir(t);
  const child = liveChild(t);
  writeHolder(path.join(dir, 'cdp.lock'), child.pid, 'verify_shortlist.js');
  const r = Locks.holdCdp({ id: 'jane', paths: { dir } });
  assert.equal(r.ok, false);
  assert.equal(r.stop, 'busy');
  assert.match(r.error, /Another browser script \(verify_shortlist\.js, pid \d+\) is using jane's Chrome\. Run browser commands one after another\./);
  fs.rmSync(path.join(dir, 'cdp.lock'));
  assert.equal(Locks.holdCdp({ id: 'jane', paths: { dir } }), null);
  Locks.release(path.join(dir, 'cdp.lock'));
});
