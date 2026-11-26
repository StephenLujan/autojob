/**
 * Applicant resolution and per-applicant paths.
 *
 * Every applicant lives in applicants/<id>/ (gitignored). applicants/_template/
 * is the only tracked applicant folder. Which applicant a script works on is
 * chosen in this order:
 *   1. --applicant <id>  (or --applicant=<id>) on the command line
 *   2. AUTOJOB_APPLICANT environment variable
 *   3. applicants/.active  (written by `node scripts/applicant.js use <id>`)
 *   4. the only applicant folder, if exactly one exists
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const APPLICANTS_DIR = path.join(ROOT, 'applicants');
const TEMPLATE_DIR = path.join(APPLICANTS_DIR, '_template');
const ACTIVE_FILE = path.join(APPLICANTS_DIR, '.active');
const ROOT_ENV_FILE = path.join(ROOT, '.env');
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const DEFAULT_CDP_PORT = 9222;

function listApplicants() {
  if (!fs.existsSync(APPLICANTS_DIR)) return [];
  return fs.readdirSync(APPLICANTS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .filter(d => fs.existsSync(path.join(APPLICANTS_DIR, d.name, 'profile.js')))
    .map(d => d.name)
    .sort();
}

function readActiveFile() {
  try { return fs.readFileSync(ACTIVE_FILE, 'utf8').trim() || null; } catch { return null; }
}

/** Remove --applicant <id> / --applicant=<id> from argv. Returns { id, rest }. */
function takeApplicantFlag(argv) {
  const rest = [];
  let id = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--applicant') { id = argv[i + 1] || null; i++; continue; }
    if (a.startsWith('--applicant=')) { id = a.slice('--applicant='.length) || null; continue; }
    rest.push(a);
  }
  return { id, rest };
}

function resolveApplicantId(explicit) {
  const all = listApplicants();
  const pick = explicit || process.env.AUTOJOB_APPLICANT || readActiveFile();
  if (pick) {
    if (!all.includes(pick)) {
      throw new Error(`Applicant "${pick}" not found in applicants/. Known: ${all.join(', ') || '(none)'}. ` +
        `Create one with: node scripts/applicant.js new <id>`);
    }
    return pick;
  }
  if (all.length === 1) return all[0];
  if (all.length === 0) {
    throw new Error('No applicants yet. Create one with: node scripts/applicant.js new <id>');
  }
  throw new Error(`Several applicants exist (${all.join(', ')}) and none is active. ` +
    `Pick one with: node scripts/applicant.js use <id>  (or pass --applicant <id>)`);
}

function applicantPaths(id) {
  const dir = path.join(APPLICANTS_DIR, id);
  const jobsDir = path.join(dir, 'jobs');
  return {
    dir,
    profile: path.join(dir, 'profile.js'),
    private: path.join(dir, 'private.js'),
    notes: path.join(dir, 'notes.md'),
    env: path.join(dir, '.env'),
    resumeMd: path.join(dir, 'resume.md'),          // what the agent reads (lib/resume.js)
    resumeRaw: path.join(dir, 'resume_raw.txt'),    // untouched extraction, for checking resume.md
    resumePrev: path.join(dir, 'resume.prev.md'),   // resume.md before the last re-extraction
    resumeLegacy: path.join(dir, 'resume_text.txt'), // old name, no longer read
    chromeProfile: path.join(dir, 'chrome-profile'),
    screenshots: path.join(dir, 'screenshots'),
    jobsDir,
    jobs: path.join(jobsDir, 'jobs.json'),
    applyLog: path.join(jobsDir, 'apply_log.json'),
  };
}

function loadProfile(id) {
  const file = applicantPaths(id).profile;
  delete require.cache[require.resolve(file)];
  return require(file);
}

/** Load secrets: the applicant's .env wins over the repo-root .env (dotenv never overrides). */
function loadEnv(id) {
  const dotenv = require('dotenv');
  if (id) dotenv.config({ path: applicantPaths(id).env, quiet: true });
  dotenv.config({ path: ROOT_ENV_FILE, quiet: true });
}

function cdpPort(profile) {
  return Number(profile && profile.browser && profile.browser.cdpPort) || DEFAULT_CDP_PORT;
}

function cdpUrl(profile) {
  return process.env.CDP_URL || `http://127.0.0.1:${cdpPort(profile)}`;
}

function resumePath(id, profile) {
  const name = profile && profile.resumeFile;
  return name ? path.join(applicantPaths(id).dir, name) : null;
}

/** Local calendar date YYYY-MM-DD (not UTC — late-night runs must not log tomorrow). */
function localDate(d = new Date()) {
  return d.toLocaleDateString('en-CA');
}

module.exports = {
  ROOT, APPLICANTS_DIR, TEMPLATE_DIR, ACTIVE_FILE, ROOT_ENV_FILE, ID_RE, DEFAULT_CDP_PORT,
  listApplicants, readActiveFile, takeApplicantFlag, resolveApplicantId,
  applicantPaths, loadProfile, loadEnv, cdpPort, cdpUrl, resumePath, localDate,
};
