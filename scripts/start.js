#!/usr/bin/env node
/**
 * start.js — the start of every session, in one command.
 *
 *   node scripts/start.js [--applicant <id>]
 *
 * Checks, in order, and stops at the first one only a person can clear:
 *   1. Node >= 22.3 and node_modules/playwright (setup finished on this computer)
 *   2. the applicant resolves (--applicant, AUTOJOB_APPLICANT or applicants/.active)
 *   3. applicant health (applicant.js show): problems go to `fix`
 *   4. guards: boards paused after a wall, blocked sign-ins, low page budgets
 *   5. Chrome answers on the applicant's port (else it runs launch_chrome.js)
 *   6. that Chrome runs from the applicant's own profile folder (chrome://version's
 *      profile path, read in a background tab that is closed again; else stop wrong-person)
 *   7. each enabled browser board that isn't paused: pw.js session, one at a time;
 *      the board's healthCheck must pass on its account page (else stop layout-changed, exit 4);
 *      a board that shows the account holder must show this applicant (else wrong-person)
 *   8. what to do next
 *
 * Prints { ok, applicant, checks: [{ check, ok, detail }], fix, notes?, personMustDo, next }
 * (plus stop and error when it stopped). Exit 0, 4 for layout-changed, or 3 when it stopped or a
 * person must do something first (it then also plays a sound and shows a
 * desktop notification, lib/notify.js). Do the `fix` items yourself; tell the
 * user the `personMustDo` sentence and wait.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const print = obj => process.stdout.write(JSON.stringify(obj) + '\n');

/** Step 1, before requiring anything that needs npm packages. */
function setupCheck(version = process.versions.node, root = ROOT) {
  const [maj, min] = String(version).split('.').map(Number);
  if (!(maj > 22 || (maj === 22 && min >= 3))) return `Node.js ${version} is too old; autojob needs 22.3 or newer.`;
  if (!fs.existsSync(path.join(root, 'node_modules', 'playwright'))) return 'The npm packages are not installed (node_modules/playwright is missing).';
  return null;
}

/** Run scripts/<script> as a child for this applicant; { status, json, stderr }. */
function runChild(script, args, id) {
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...args, '--applicant', id],
    { cwd: ROOT, encoding: 'utf8', env: process.env, maxBuffer: 16 * 1024 * 1024 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { status: r.status, json, stderr: String(r.stderr || '').split('\n')[0] };
}

async function probe(cdpUrl) {
  try {
    const r = await fetch(`${cdpUrl}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function main() {
  const setupProblem = setupCheck();
  if (setupProblem) {
    print({ ok: false, applicant: null, checks: [{ check: 'setup', ok: false, detail: setupProblem }], fix: [],
      personMustDo: "Setup isn't finished on this computer.",
      next: 'Follow section 0 of applicant-setup.md (install Node.js 22.3+ and run npm install), then run node scripts/start.js again.' });
    process.exitCode = 3;
    return;
  }
  const A = require('./lib/applicant');
  const Health = require('./lib/health');
  const Guards = require('./lib/guards');
  const Boards = require('./lib/boards');
  const Cdp = require('./lib/cdp');
  const S = require('./lib/jobstore');
  const Locks = require('./lib/locks');
  const { out } = require('./lib/out');
  const { notify } = require('./lib/notify');
  const Stops = require('./lib/stops');

  const checks = [{ check: 'setup', ok: true, detail: `Node.js ${process.versions.node}, packages installed` }];
  const fix = [];
  const personMustDo = [];
  let stopCode = null, stopError = null, error = null;
  let id = null, profile = null;
  let notes = []; // not problems: e.g. boards whose terms no person has reviewed

  const finish = () => {
    const ok = !stopCode && !error && !personMustDo.length;
    let next;
    if (!ok) next = 'When that is done, run node scripts/start.js again.';
    else {
      let pending = false;
      try {
        const jobs = S.loadJobs(A.applicantPaths(id));
        pending = S.pendingFollowUps(jobs).length > 0 ||
          S.uniqueJobs(jobs).some(j => /^(shortlisted|applying:|submitted-unconfirmed)/.test(S.statusOf(j)));
      } catch {}
      next = pending ? 'node scripts/jobs.js next' : 'The shortlist is empty: build a new one (job-search.md).';
      if (fix.length) next = `Do the fix items first, then ${next}`;
    }
    const pm = personMustDo.join(' ') || null;
    out({ ok, applicant: id, checks, fix, ...(notes.length ? { notes } : {}), personMustDo: pm, next,
      ...(stopCode ? { stop: stopCode, error: stopError } : error ? { error } : {}) });
    if (pm) notify(pm, { profile });
    process.exitCode = ok ? 0 : stopCode === 'layout-changed' ? Stops.LAYOUT_EXIT : 3;
  };
  const stopWith = (code, sentence) => { stopCode = code; stopError = sentence; personMustDo.push(sentence); };

  // 2. Applicant
  const { id: flagId } = A.takeApplicantFlag(process.argv.slice(2));
  try { id = A.resolveApplicantId(flagId); } catch (e) {
    checks.push({ check: 'applicant', ok: false, detail: e.message });
    fix.push('Pick the applicant: node scripts/applicant.js list, then node scripts/applicant.js use <id>. For a new person, follow applicant-setup.md.');
    error = e.message;
    return finish();
  }
  profile = A.loadProfile(id);
  const paths = A.applicantPaths(id);
  const name = `${profile.firstName || ''} ${profile.lastName || ''}`.trim() || id;
  checks.push({ check: 'applicant', ok: true, detail: `${id} (${name})` });

  // 3. Health
  const health = Health.profileHealth(id);
  checks.push({ check: 'profile', ok: health.problems.length === 0,
    detail: health.problems.length ? `${health.problems.length} problem(s), listed under fix` : 'no problems' });
  fix.push(...health.problems);
  notes = health.notes || [];

  // 4. Guards
  const summary = Guards.summary(paths, { profile });
  const paused = new Map(summary.blocks.map(b => [b.board, b]));
  const guardLines = Guards.summarySentences(summary);
  checks.push({ check: 'guards', ok: paused.size === 0, detail: guardLines.join(' ') || 'no board is paused' });

  // 5. Chrome on the applicant's port
  const cdpUrl = A.cdpUrl(profile);
  const port = A.cdpPort(profile);
  let launched = false;
  if (!(await probe(cdpUrl))) {
    const r = runChild('launch_chrome.js', [], id);
    launched = !!(r.json && r.json.ok);
    if (!launched || !(await probe(cdpUrl))) {
      checks.push({ check: 'chrome', ok: false, detail: (r.json && r.json.error) || r.stderr || `Chrome did not start on port ${port}` });
      error = `${name}'s Chrome could not be started on port ${port}.`;
      fix.push(`Start Chrome: node scripts/launch_chrome.js (${(r.json && r.json.error) || 'see its output'}).`);
      return finish();
    }
  }
  checks.push({ check: 'chrome', ok: true, detail: `port ${port}${launched ? ' (started now)' : ''}` });

  // 6. The window is the applicant's own (chrome://version's profile path, read under the CDP lock)
  const busy = Locks.holdCdp({ id, paths });
  if (busy) {
    checks.push({ check: 'window', ok: false, detail: busy.error });
    error = busy.error;
    fix.push('Wait for the other browser script to finish, then run node scripts/start.js again.');
    return finish();
  }
  let w;
  try { w = await Cdp.windowCheck({ paths, cdpUrl, id }); }
  finally { Locks.release(Locks.cdpLockFile(paths)); }
  checks.push({ check: 'window', ok: w.ok, detail: w.detail });
  if (!w.ok) {
    stopWith('wrong-person', `The Chrome on port ${port} isn't ${name}'s own window. Close it, then say 'try again'.`);
    return finish();
  }

  // 7. Each enabled browser board, one at a time
  for (const boardId of Boards.enabledIds(profile)) {
    const board = Boards.get(boardId);
    const check = `session ${boardId}`;
    if (paused.has(boardId)) {
      checks.push({ check, ok: false, detail: 'skipped: the board is paused (see guards)' });
      continue;
    }
    const r = runChild('pw.js', ['session', boardId], id);
    const j = r.json;
    if (!j) { checks.push({ check, ok: false, detail: r.stderr || 'no output' }); fix.push(`pw.js session ${boardId} gave no result: ${r.stderr || 'no output'}`); continue; }
    if (j.ok === false) {
      checks.push({ check, ok: false, detail: j.error });
      if (j.personMustDo) personMustDo.push(j.personMustDo);
      else fix.push(`${board.name}: ${j.error}`);
      continue;
    }
    if (j.signedIn) {
      if (j.layout && !j.layout.ok) {
        const missing = (j.layout.missing || []).join(', ');
        checks.push({ check, ok: false, detail: `signed in, but the page layout changed${missing ? ` (missing: ${missing})` : ''}` });
        stopWith('layout-changed', Stops.layoutChanged(board).error);
        return finish();
      }
      if (board.showsIdentity && !(j.identity && (j.identity.nameFound || j.identity.emailFound))) {
        checks.push({ check, ok: false, detail: `signed in, but the page doesn't show ${name}` });
        stopWith('wrong-person', `${board.name} is signed in as someone else, or the page didn't show ${name}. Check the account in the Chrome window.`);
        return finish();
      }
      checks.push({ check, ok: true, detail: board.showsIdentity ? `signed in as ${name}` : 'signed in' });
      continue;
    }
    const secretNames = Health.signInSecrets(board);
    if (board.loginUrl && secretNames.length && secretNames.every(k => process.env[k])) {
      checks.push({ check, ok: false, detail: 'not signed in' });
      fix.push(`Sign in to ${board.name}: node scripts/pw.js boardAction ${boardId} signIn`);
    } else {
      checks.push({ check, ok: false, detail: 'not signed in' });
      personMustDo.push(`Sign in to ${board.name} in the Chrome window.`);
    }
  }

  // 8. Next
  return finish();
}

if (require.main === module) {
  main().catch(e => { print({ ok: false, error: String(e.message).split('\n')[0] }); process.exitCode = 1; });
}
module.exports = { setupCheck };
