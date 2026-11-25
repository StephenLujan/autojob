/**
 * screen_jobs.js — run the applicant's opt-in screening filters
 * (profile.search.filters; modules in scripts/filters/) over tracked jobs.
 *
 *   node scripts/screen_jobs.js            screen jobs with status "new" that haven't been screened
 *   node scripts/screen_jobs.js --all      re-screen every open job
 *   node scripts/screen_jobs.js --skip     also set jobs in a filter's skip buckets to "skipped"
 *   node scripts/screen_jobs.js <jobId>... screen only these
 *
 * Writes job.screen = { <filterId>: { bucket, signals } }. Prints each filter's
 * buckets in order (most applyable first). Filters are pre-filters over card
 * text: verify keepers from the posting body before shortlisting.
 */
const { getContext } = require('./lib/context');
const S = require('./lib/jobstore');
const Filters = require('./lib/filters');

const ctx = getContext();
const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');

function main() {
  const args = ctx.argv;
  const filters = Filters.enabledFor(ctx.profile);
  if (!filters.length) {
    out({ ok: true, applicant: ctx.id, message: 'No screening filters enabled (profile.search.filters is empty). Nothing to do.', available: Filters.ids() });
    return;
  }
  const all = args.includes('--all');
  const doSkip = args.includes('--skip');
  const ids = args.filter(a => !a.startsWith('--'));
  const jobs = S.loadJobs(ctx.paths);

  const targets = S.uniqueJobs(jobs).filter(j => {
    if (ids.length) return ids.includes(j.jobId);
    if (S.CLOSED.has(S.statusOf(j))) return false;
    if (all) return true;
    return S.statusOf(j) === 'new' && filters.some(f => !(j.screen && j.screen[f.id]));
  });

  const report = {};
  const skipped = [];
  for (const job of targets) {
    for (const f of filters) {
      const r = f.classify(job);
      for (const j of jobs) if (j.jobId === job.jobId) j.screen = { ...(j.screen || {}), [f.id]: r };
      (report[f.id] = report[f.id] || {});
      (report[f.id][r.bucket] = report[f.id][r.bucket] || []).push(`${job.title} @ ${job.company} | ${job.location} | ${job.jobId}${r.signals.length ? ` | ${r.signals.join('; ')}` : ''}`);
      const bucketInfo = (f.buckets || {})[r.bucket] || {};
      if (doSkip && bucketInfo.skip && S.statusOf(job) === 'new') skipped.push({ jobId: job.jobId, filter: f.id, bucket: r.bucket });
    }
  }
  S.saveJobs(ctx.paths, jobs);
  for (const s of skipped) {
    if (S.statusOf(jobs.find(j => j.jobId === s.jobId)) !== 'new') continue; // already skipped by another filter
    S.setStatus(ctx.paths, jobs, s.jobId, 'skipped', { note: `filter ${s.filter}: ${s.bucket}` });
  }

  console.log(`Applicant ${ctx.id}: screened ${targets.length} job(s) with ${filters.map(f => f.id).join(', ')}.`);
  for (const f of filters) {
    const order = Object.keys(f.buckets || {});
    const buckets = Object.keys(report[f.id] || {}).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    console.log(`\n=== ${f.name} (${f.id}) ===`);
    for (const b of buckets) {
      const info = (f.buckets || {})[b] || {};
      const rows = report[f.id][b];
      console.log(`\n[${b}] ${rows.length} — ${info.meaning || ''}${info.skip ? (doSkip ? '  → set to skipped' : '  (skip bucket; run with --skip to mark skipped)') : ''}`);
      if (!info.skip || !doSkip) for (const r of rows) console.log(`  ${r}`);
    }
  }
}

main();
