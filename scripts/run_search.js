/**
 * run_search.js — the batch part of building a shortlist (job-search.md steps 0
 * and 2–5), one script after another:
 *
 *   feeds      node scripts/fetch_feeds.js            (only with profile.search.employers)
 *   screen     node scripts/screen_jobs.js --skip     (only with profile.search.filters; skips only flags on card or feed text)
 *   addresses  node scripts/resolve_addresses.js      (the one visit per job page: text, apply type, address)
 *   rescreen   node scripts/screen_jobs.js            (only with profile.search.filters; full-text re-screen, never --skip)
 *   commute    node scripts/check_commute.js          (default scope, never --all; needs GOOGLE_MAPS_API_KEY)
 *
 *   node scripts/run_search.js [--steps feeds,screen,addresses,rescreen,commute] [--applicant <id>]
 *
 * Each step runs as its own process, one at a time. The run stops at the first
 * step that stops (exit 3: a wall, a page budget, a busy browser; its
 * personMustDo is printed) or fails. Searching the browser boards stays with
 * the agent (pw.js search / extractJobs), and so does judging misfits: the run
 * ends with next: node scripts/jobs.js list --status new.
 *
 * Prints { ok, applicant, steps: [{ step, status, summary, flagged?, skipped? }], stoppedAt?,
 * personMustDo?, flaggedHint?, next }. steps[].flagged lists the flagged jobs a
 * screening step left open: every flag of the rescreen step, and the screen
 * step's flags on saved page text (from a visit that ran before the rescreen
 * step could). flaggedHint says how to check them. steps[].skipped lists the
 * jobs the screen step's --skip set to skipped, and its summary keeps their count.
 * Exit 0, 3 when a step stopped, 1 when a step failed.
 */
const path = require('path');
const { spawnSync } = require('child_process');

const ORDER = ['feeds', 'screen', 'addresses', 'rescreen', 'commute'];
const SCRIPTS = {
  feeds: { script: 'fetch_feeds.js', args: [] },
  screen: { script: 'screen_jobs.js', args: ['--skip'], listFlagged: true },
  addresses: { script: 'resolve_addresses.js', args: [] },
  rescreen: { script: 'screen_jobs.js', args: [], listFlagged: true },
  commute: { script: 'check_commute.js', args: [] },
};
const NEXT = 'node scripts/jobs.js list --status new';

/**
 * The steps to run, in order, each with `skip` (a reason) when it doesn't apply.
 * -> { steps: [{ step, script, args, skip? }] } or { error }.
 */
function planSteps(profile = {}, env = {}, stepsArg) {
  let wanted = ORDER;
  if (stepsArg !== undefined && stepsArg !== null) {
    const list = String(stepsArg).split(',').map(s => s.trim()).filter(Boolean);
    const unknown = list.filter(s => !ORDER.includes(s));
    if (!list.length || unknown.length) return { error: `--steps takes a comma list of: ${ORDER.join(', ')}${unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''}` };
    wanted = ORDER.filter(s => list.includes(s));
  }
  const search = profile.search || {};
  const commuteOff = (profile.commute || {}).mode === 'OFF';
  // addresses always runs: it saves the text and apply type later steps read, also with commute OFF.
  const skipFor = {
    feeds: !(Array.isArray(search.employers) && search.employers.length) && 'no search.employers',
    screen: !(Array.isArray(search.filters) && search.filters.length) && 'no search.filters',
    rescreen: !(Array.isArray(search.filters) && search.filters.length) && 'no search.filters',
    commute: commuteOff ? 'commute.mode is OFF'
      : !env.GOOGLE_MAPS_API_KEY && 'GOOGLE_MAPS_API_KEY is not set, so the commute check was skipped (applicant-setup.md has the Maps key steps)',
  };
  return { steps: wanted.map(step => ({ step, ...SCRIPTS[step], ...(skipFor[step] ? { skip: skipFor[step] } : {}) })) };
}

/** One line for a step's output: JSON totals, error or message, else the last text line. */
function summarize(stdout = '', stderr = '') {
  const text = String(stdout).trim();
  try {
    const j = JSON.parse(text);
    if (j && typeof j === 'object') {
      if (j.ok === false) return j.error || j.stop || 'failed';
      const nums = Object.entries(j.totals && typeof j.totals === 'object' ? j.totals : j)
        .filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k} ${v}`);
      return j.message || nums.join(', ') || 'done';
    }
  } catch {}
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^=+.*=+$/.test(l) && !/^Next:/i.test(l));
  return (lines.pop() || String(stderr).trim().split(/\r?\n/)[0] || '').slice(0, 300);
}

/** The personMustDo (or the stop sentence) from a stopped step's output. */
function stopSentence(stdout = '') {
  const text = String(stdout).trim();
  try { const j = JSON.parse(text); if (j && (j.personMustDo || j.error)) return j.personMustDo || j.error; } catch {}
  const lines = text.split(/\r?\n/).map(l => l.trim());
  return lines.find(l => /person|^Stopped /.test(l)) || lines.filter(Boolean).pop() || '';
}

/**
 * The `[flagged]` lines of screen_jobs.js output (or the `[skipped]` ones, with
 * mark 'skipped'), each as "<filter id>: <rest>".
 */
function flaggedLines(stdout = '', mark = 'flagged') {
  const found = [];
  let filterId = '';
  for (const line of String(stdout).split(/\r?\n/)) {
    const head = line.match(/^=== .* \(([^)]+)\) ===$/);
    if (head) { filterId = head[1]; continue; }
    const m = line.match(/^\s*\[([a-z]+)\]\s*(.*)$/);
    if (m && m[1] === mark) found.push(`${filterId}: ${m[2]}`);
  }
  return found;
}

/**
 * Run the planned steps with runner(step) -> { status, stdout, stderr }, one at a
 * time; stop at exit 3 or any other non-zero exit.
 */
function runSteps(steps, runner) {
  const results = [];
  for (const s of steps) {
    if (s.skip) { results.push({ step: s.step, status: 'skipped', summary: s.skip }); continue; }
    const r = runner(s) || {};
    if (r.status === 3) {
      const personMustDo = stopSentence(r.stdout);
      results.push({ step: s.step, status: 'stopped', summary: summarize(r.stdout, r.stderr) });
      return { ok: false, results, stoppedAt: s.step, personMustDo, exitCode: 3 };
    }
    if (r.status !== 0) {
      results.push({ step: s.step, status: 'failed', summary: summarize(r.stdout, r.stderr) || `exit code ${r.status}` });
      return { ok: false, results, stoppedAt: s.step, exitCode: 1 };
    }
    const entry = { step: s.step, status: 'ok', summary: summarize(r.stdout, r.stderr) };
    if (s.listFlagged) {
      entry.flagged = flaggedLines(r.stdout);
      const skipped = flaggedLines(r.stdout, 'skipped');
      if (skipped.length) entry.skipped = skipped;
      if (entry.flagged.length) {
        // Keep screen_jobs.js's "Skipped N flagged job(s)." count next to the held flags.
        const skipCount = String(r.stdout).split(/\r?\n/).map(l => l.trim()).find(l => /^Skipped \d+ flagged job\(s\)\.$/.test(l));
        entry.summary = `${skipCount ? `${skipCount} ` : ''}${entry.flagged.length} job(s) flagged on the full posting text; not skipped, check each quote`;
      }
    }
    results.push(entry);
  }
  return { ok: true, results, exitCode: 0 };
}

function childRunner(id) {
  return s => spawnSync(process.execPath, [path.join(__dirname, s.script), ...s.args, '--applicant', id],
    { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: process.env, maxBuffer: 64 * 1024 * 1024 });
}

function main() {
  const { getContext } = require('./lib/context');
  const { out } = require('./lib/out');
  const ctx = getContext();
  const args = [...ctx.argv];
  const i = args.indexOf('--steps');
  const plan = planSteps(ctx.profile, process.env, i === -1 ? undefined : (args[i + 1] || ''));
  if (plan.error) { out({ ok: false, error: plan.error }); process.exitCode = 1; return; }
  const r = runSteps(plan.steps, childRunner(ctx.id));
  out({
    ok: r.ok, applicant: ctx.id,
    steps: r.results,
    ...(r.stoppedAt ? { stoppedAt: r.stoppedAt } : {}),
    ...(r.personMustDo ? { personMustDo: r.personMustDo } : {}),
    ...(r.results.some(x => x.flagged && x.flagged.length) ? { flaggedHint: `For each job under steps[].flagged, open its saved text (applicants/${ctx.id}/jobs/text/) and check the quote. Skip it only if the quote holds: node scripts/jobs.js set <jobId> skipped --note "<filter>: <quote>".` } : {}),
    next: r.ok ? NEXT : `Deal with the ${r.stoppedAt} step first (see its summary), then run the remaining steps with --steps.`,
  });
  process.exitCode = r.exitCode;
}

if (require.main === module) main();
module.exports = { ORDER, planSteps, runSteps, summarize, stopSentence, flaggedLines };
