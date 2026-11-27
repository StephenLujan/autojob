/**
 * Retention rules for an applicant folder (event-based, no time limits):
 *   - a job that was never applied to (skipped, expired, failed-abandoned): its posting
 *     text, answers log, fill plans and screenshots may be deleted with the applicant's OK;
 *   - an applied job keeps everything while the applicant may need proof (work-search records);
 *   - staged fixtures (fixtures-staging/) are deleted once a person has reviewed them;
 *   - the Chrome profile and the whole folder go when you stop helping someone (by hand, with OK).
 *
 *   plan(paths, jobs) -> { files: [{ file, kind, jobId?, bytes }], groups: { <kind>: { files, bytes } } }
 *   remove(paths, files) -> { deleted, bytes }
 *
 * Never lists or deletes jobs.json, apply_log.json, profile.js, .env, private.js or
 * anything in chrome-profile/. A file that also belongs to a job still in play or applied
 * is kept.
 */
const fs = require('fs');
const path = require('path');
const S = require('./jobstore');
const PostingText = require('./postingtext');

const NEVER_APPLIED = new Set(['skipped', 'expired', 'failed-abandoned']);
const PROTECTED = new Set(['jobs.json', 'apply_log.json', 'profile.js', '.env', 'private.js']);
const KINDS = ['posting text', 'answers log', 'fill plan', 'screenshot', 'staged fixture'];

function dirsOf(paths) {
  const jobsDir = paths.jobsDir || path.join(paths.dir, 'jobs');
  return {
    text: path.join(jobsDir, 'text'),
    answers: paths.answersDir || path.join(jobsDir, 'answers'),
    plans: paths.plansDir || path.join(jobsDir, 'plans'),
    screenshots: paths.screenshots || path.join(paths.dir, 'screenshots'),
    fixtures: paths.fixturesStaging || path.join(paths.dir, 'fixtures-staging'),
    chromeProfile: paths.chromeProfile || path.join(paths.dir, 'chrome-profile'),
  };
}

const filesIn = dir => {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(dir, e.name)); } catch { return []; }
};

const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Name tokens a job's files carry: its safeJobId, and a long-enough nativeId as a whole token. */
function matcher(job) {
  const tokens = [PostingText.safeJobId(job.jobId)];
  if (job.nativeId && String(job.nativeId).length >= 6) tokens.push(String(job.nativeId));
  const re = new RegExp(`(?:^|[^A-Za-z0-9])(?:${tokens.map(escapeRe).join('|')})(?:[^A-Za-z0-9]|$)`);
  return name => re.test(name);
}

/** True when the file may be touched at all (inside the folder, not a protected file, not the Chrome profile). */
function deletable(paths, file) {
  const d = dirsOf(paths);
  const rel = path.relative(paths.dir, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (PROTECTED.has(path.basename(file))) return false;
  const inChrome = path.relative(d.chromeProfile, file);
  return inChrome.startsWith('..') || path.isAbsolute(inChrome);
}

function plan(paths, jobs) {
  const d = dirsOf(paths);
  const uniq = S.uniqueJobs(jobs || []);
  const closed = uniq.filter(j => NEVER_APPLIED.has(S.statusOf(j)));
  const kept = uniq.filter(j => !NEVER_APPLIED.has(S.statusOf(j))).map(matcher);
  const out = [];
  const seen = new Set();
  const add = (file, kind, jobId) => {
    if (seen.has(file) || !deletable(paths, file)) return;
    seen.add(file);
    let bytes = 0;
    try { bytes = fs.statSync(file).size; } catch { return; }
    out.push({ file, kind, ...(jobId ? { jobId } : {}), bytes });
  };
  const keptByOther = name => kept.some(m => m(name));
  for (const job of closed) {
    const safe = PostingText.safeJobId(job.jobId);
    const mine = matcher(job);
    const text = PostingText.textPath(paths, job.jobId);
    if (fs.existsSync(text)) add(text, 'posting text', job.jobId);
    for (const f of filesIn(d.answers)) if (path.basename(f).startsWith(`${safe}.`)) add(f, 'answers log', job.jobId);
    for (const f of filesIn(d.plans)) if (mine(path.basename(f)) && !keptByOther(path.basename(f))) add(f, 'fill plan', job.jobId);
    for (const f of filesIn(d.screenshots)) if (mine(path.basename(f)) && !keptByOther(path.basename(f))) add(f, 'screenshot', job.jobId);
  }
  for (const f of filesIn(d.fixtures)) add(f, 'staged fixture');
  const groups = {};
  for (const k of KINDS) {
    const list = out.filter(f => f.kind === k);
    if (list.length) groups[k] = { files: list.length, bytes: list.reduce((n, f) => n + f.bytes, 0) };
  }
  return { files: out, groups };
}

function remove(paths, files) {
  let deleted = 0, bytes = 0;
  for (const f of files) {
    if (!deletable(paths, f.file)) continue;
    try { fs.unlinkSync(f.file); deleted++; bytes += f.bytes || 0; } catch {}
  }
  return { deleted, bytes };
}

const size = n => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

module.exports = { NEVER_APPLIED, PROTECTED, KINDS, plan, remove, deletable, size };
