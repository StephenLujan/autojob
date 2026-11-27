/**
 * screen_jobs.js — run the applicant's opt-in screening filters
 * (profile.search.filters; modules in scripts/filters/) over tracked jobs.
 *
 *   node scripts/screen_jobs.js            screen jobs with status "new" that haven't been screened
 *   node scripts/screen_jobs.js --all      re-screen every open job
 *   node scripts/screen_jobs.js --skip     also set jobs a filter flagged to "skipped"
 *   node scripts/screen_jobs.js <jobId>... screen only these
 *
 * Writes job.screen = { <filterId>: { verdict, evidence, hash } } and prints, per filter,
 * the verdict counts, the filter's hint for each verdict that occurred, and the flagged
 * jobs with their quotes. Scans saved posting text when present, else card text only.
 */
const { getContext } = require('./lib/context');
const S = require('./lib/jobstore');
const Filters = require('./lib/filters');
const Screening = require('./lib/screening');
const Locks = require('./lib/locks');

const ctx = getContext();
const NEXT = 'node scripts/jobs.js list --status new';
const { out } = require('./lib/out');

function main() {
  const args = ctx.argv;
  const filters = Filters.enabledFor(ctx.profile);
  if (!filters.length) {
    out({ ok: true, applicant: ctx.id, message: 'No screening filters enabled (profile.search.filters is empty). Nothing to do.', available: Filters.ids(), next: NEXT });
    return;
  }
  const all = args.includes('--all');
  const doSkip = args.includes('--skip');
  const ids = args.filter(a => !a.startsWith('--'));
  Locks.exitIfBusy(() => S.holdJobsLock(ctx.paths));
  const jobs = S.loadJobs(ctx.paths);

  const targets = Screening.selectTargets(ctx.paths, jobs, filters, { all, ids });
  const filterOptionsFor = Screening.filterOptionsFor(ctx.profile);
  for (const job of targets) Screening.screenJob(ctx.paths, jobs, job, filters, filterOptionsFor);
  S.saveJobs(ctx.paths, jobs);

  const fids = filters.map(f => f.id);
  const picks = Screening.applySkips(ctx.paths, jobs, S.uniqueJobs(jobs).filter(j => targets.some(t => t.jobId === j.jobId)), filters, { skip: doSkip });

  console.log(`Applicant ${ctx.id}: screened ${targets.length} job(s) with ${fids.join(', ')}.`);
  const screened = S.uniqueJobs(jobs).filter(j => targets.some(t => t.jobId === j.jobId));
  for (const f of filters) {
    console.log(`\n=== ${f.name} (${f.id}) ===`);
    for (const line of Screening.verdictSummary(f, screened)) console.log(line);
    for (const job of screened) {
      const v = job.screen && job.screen[f.id];
      if (!v || v.verdict !== 'flagged') continue;
      console.log(`  [flagged] ${job.title} @ ${job.company} | ${job.location} | ${job.jobId} | ${(v.evidence || []).map(e => `"${e.quote}"`).join('; ')}`);
    }
  }
  if (picks.length) console.log(doSkip ? `\nSkipped ${picks.length} flagged job(s).` : `\n${picks.length} flagged job(s) still new; run with --skip to mark them skipped.`);
  console.log(`\nNext: ${NEXT} (mark obvious misfits skipped)`);
}

main();
