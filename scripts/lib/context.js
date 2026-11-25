/**
 * One-call setup for scripts that act on the active applicant:
 *   const ctx = require('./lib/context').getContext();
 *   ctx.id, ctx.profile, ctx.paths, ctx.argv (args with --applicant removed),
 *   ctx.cdpUrl, ctx.resumePath
 * Loads the applicant's .env, then the repo-root .env.
 */
const fs = require('fs');
const A = require('./applicant');

function getContext() {
  const { id: flagId, rest } = A.takeApplicantFlag(process.argv.slice(2));
  let id;
  try {
    id = A.resolveApplicantId(flagId);
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, error: e.message }, null, 2) + '\n');
    process.exit(2);
  }
  A.loadEnv(id);
  const profile = A.loadProfile(id);
  const paths = A.applicantPaths(id);
  fs.mkdirSync(paths.jobsDir, { recursive: true });
  return {
    id,
    profile,
    paths,
    argv: rest,
    cdpUrl: A.cdpUrl(profile),
    resumePath: A.resumePath(id, profile),
  };
}

module.exports = { getContext };
