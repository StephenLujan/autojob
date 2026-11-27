/**
 * Lock files: one process at a time per resource.
 *
 *   paths.cdpLock  (applicants/<id>/cdp.lock)            one browser script per applicant's Chrome
 *   paths.jobsLock (applicants/<id>/jobs/jobs.json.lock) one jobs.json writer at a time
 *
 * A lock file holds { pid, script, since }. It is created with
 * fs.openSync(file, 'wx'), so only one process can create it. A lock whose
 * process has exited (or whose file is unreadable and not brand new) is stale
 * and is replaced. The caller's own pid counts as already held, so taking a
 * lock twice in one process is fine. hold() releases the lock when the process
 * exits, including on Ctrl+C (SIGINT) and SIGTERM.
 *
 * Agents never edit or delete lock files; only a person does.
 */
const fs = require('fs');
const path = require('path');
const Stops = require('./stops');

const FRESH_MS = 2000; // an empty lock file this young is still being written by its creator

class LockBusyError extends Error {
  constructor(file, holder) {
    super(`${path.basename(file)} is held by ${holder.script || 'another script'} (pid ${holder.pid ?? 'unknown'})`);
    this.name = 'LockBusyError';
    this.file = file;
    this.holder = holder;
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
}

/** True unless the pid is gone (process.kill(pid, 0) throws ESRCH). */
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}

/** The holder recorded in the file, or null when the file is missing or unreadable. */
function readHolder(file) {
  try {
    const h = JSON.parse(fs.readFileSync(file, 'utf8'));
    return h && typeof h === 'object' && Number.isInteger(h.pid) ? h : null;
  } catch { return null; }
}

/** The live holder other than this process, or null. A fresh empty file counts as held (its creator is writing it). */
function liveHolder(file) {
  if (!fs.existsSync(file)) return null;
  const h = readHolder(file);
  if (!h) {
    let age = Infinity;
    try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { return null; }
    return age < FRESH_MS ? { pid: null, script: 'another script', since: null } : null;
  }
  if (h.pid === process.pid) return null;
  return isAlive(h.pid) ? h : null;
}

const mine = new Set(); // lock files this process created

/**
 * Take the lock. Waits up to waitMs for a live holder, then throws LockBusyError { holder }.
 * Returns { file, reentrant } (reentrant: this process already held it).
 */
function acquire(file, { waitMs = 0 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = Date.now() + waitMs;
  let staleTries = 0;
  for (;;) {
    try {
      const fd = fs.openSync(file, 'wx');
      try {
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, script: path.basename(process.argv[1] || 'node'), since: new Date().toISOString() }));
      } finally { fs.closeSync(fd); }
      mine.add(file);
      return { file, reentrant: false };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const h = readHolder(file);
    if (h && h.pid === process.pid) return { file, reentrant: true };
    const holder = liveHolder(file);
    if (!holder) {
      // Stale: the holder exited without cleaning up. Replace it, unless it changed meanwhile.
      if (++staleTries > 5) throw new Error(`can't replace the stale lock ${file}`);
      const again = readHolder(file);
      if (JSON.stringify(again) === JSON.stringify(h)) { try { fs.unlinkSync(file); } catch {} }
      continue;
    }
    const left = deadline - Date.now();
    if (left <= 0) throw new LockBusyError(file, holder);
    sleepSync(Math.min(100, left));
  }
}

/** Remove the lock if this process holds it. */
function release(file) {
  const h = readHolder(file);
  if (h && h.pid === process.pid) { try { fs.unlinkSync(file); } catch {} }
  mine.delete(file);
}

let handlersOn = false;
function releaseAll() { for (const f of [...mine]) release(f); }
function installHandlers() {
  if (handlersOn) return;
  handlersOn = true;
  process.on('exit', releaseAll);
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.on(sig, () => { releaseAll(); process.exit(code); });
  }
}

/** acquire(), and release when the process exits (normally, on SIGINT or on SIGTERM). */
function hold(file, opts = {}) {
  const r = acquire(file, opts);
  if (!r.reentrant) installHandlers();
  return r;
}

/** The holder { pid, script, since } when another live process holds the lock, else null. */
function heldByOther(file) {
  return file ? liveHolder(file) : null;
}

/** applicants/<id>/cdp.lock for a paths object (tests may pass only dir). */
const cdpLockFile = paths => (paths && (paths.cdpLock || (paths.dir && path.join(paths.dir, 'cdp.lock')))) || null;
/** applicants/<id>/jobs/jobs.json.lock for a paths object (tests may pass only jobs / jobsDir). */
const jobsLockFile = paths => (paths && (paths.jobsLock
  || (paths.jobsDir && path.join(paths.jobsDir, 'jobs.json.lock'))
  || (paths.jobs && `${paths.jobs}.lock`))) || null;

/**
 * The browser lock for a script about to attach to the applicant's Chrome.
 * Returns null once held, or a stop 'busy' result when another browser script holds it.
 */
function holdCdp(ctx) {
  const file = cdpLockFile(ctx.paths);
  if (!file) return null;
  try { hold(file, { waitMs: 0 }); return null; } catch (e) {
    if (!(e instanceof LockBusyError)) throw e;
    const h = e.holder;
    return Stops.stop('busy', `Another browser script (${h.script || 'unknown'}, pid ${h.pid ?? 'unknown'}) is using ${ctx.id}'s Chrome. Run browser commands one after another.`);
  }
}

/** For CLIs: run fn (which takes a lock); on LockBusyError print a stop 'busy' and exit 3. */
function exitIfBusy(fn, print = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n')) {
  try { return fn(); } catch (e) {
    if (!(e instanceof LockBusyError)) throw e;
    print(Stops.stop('busy', e.message));
    process.exit(Stops.STOP_EXIT);
  }
}

module.exports = {
  LockBusyError, acquire, release, hold, heldByOther, readHolder, isAlive,
  cdpLockFile, jobsLockFile, holdCdp, exitIfBusy,
};
