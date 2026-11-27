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

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Returns problem strings for search.filters / search.filterOptions (same shape as envProblems). Never throws. */
function validateFilterOptions(profile) {
  const Filters = require('./filters');
  const out = [];
  const search = (profile && profile.search) || {};
  const registered = Filters.ids();
  for (const id of search.filters || []) {
    if (!registered.includes(id)) out.push(`search.filters lists unknown filter id "${id}"`);
  }
  const opts = search.filterOptions;
  if (opts === undefined) return out;
  if (!isPlainObject(opts)) { out.push('search.filterOptions must be an object'); return out; }
  for (const [id, filterOpts] of Object.entries(opts)) {
    if (!registered.includes(id)) { out.push(`search.filterOptions has unknown filter id "${id}"`); continue; }
    if (!isPlainObject(filterOpts)) { out.push(`search.filterOptions.${id} must be an object`); continue; }
    const allowed = Filters.get(id).optionKeys || [];
    for (const [key, val] of Object.entries(filterOpts)) {
      if (!allowed.includes(key)) {
        out.push(`search.filterOptions.${id} has unknown option "${key}"` +
          (allowed.length ? ` (allowed: ${allowed.join(', ')})` : ' (this filter takes no options)'));
        continue;
      }
      if (!Array.isArray(val) || val.some(v => typeof v !== 'string' || v.trim() === '')) {
        out.push(`search.filterOptions.${id}.${key} must be an array of non-empty strings`);
      }
    }
  }
  return out;
}

const EMPLOYER_TYPES = ['greenhouse', 'lever', 'ashby'];
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const EMPLOYER_KEYS = new Set(['type', 'slug', 'company', 'location', 'allInMarket', 'ref']);
const DEFAULT_CATALOGUE_FILE = path.join(__dirname, 'data', 'employer-catalogue.json');

/** Load the employer catalogue. [] if the file is missing; throws naming the file if it is malformed. */
function loadEmployerCatalogue(file = DEFAULT_CATALOGUE_FILE) {
  if (!fs.existsSync(file)) return [];
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error(`${file} is not valid JSON`); }
  if (!Array.isArray(data)) throw new Error(`${file} must be a JSON array`);
  const problems = [];
  const seen = new Map();
  data.forEach((entry, i) => {
    const missing = ['name', 'type', 'slug', 'company'].filter(k => !entry || typeof entry !== 'object' || !entry[k]);
    if (missing.length) { problems.push(`${file}: entry [${i}] is missing: ${missing.join(', ')}`); return; }
    const key = String(entry.name).toLowerCase();
    if (seen.has(key)) problems.push(`${file}: entry [${i}] duplicates name "${entry.name}" (also at [${seen.get(key)}])`);
    else seen.set(key, i);
  });
  if (problems.length) throw new Error(problems.join('; '));
  return data;
}

/** Returns problem strings for profile.search.employers. Never throws. */
function validateEmployers(profile, catalogue = []) {
  const problems = [];
  try {
    const employers = profile && profile.search && profile.search.employers;
    if (employers === undefined) return problems;
    if (!Array.isArray(employers)) return ['search.employers must be an array'];
    const names = (Array.isArray(catalogue) ? catalogue : [])
      .filter(c => c && c.name !== undefined).map(c => String(c.name));
    const known = new Set(names.map(n => n.toLowerCase()));
    const badLocation = e => e.location !== undefined && (typeof e.location !== 'string' || !e.location.trim());
    const badAll = e => e.allInMarket !== undefined && typeof e.allInMarket !== 'boolean';
    employers.forEach((e, i) => {
      const where = `search.employers[${i}]`;
      if (!isPlainObject(e)) { problems.push(`${where} must be an object`); return; }
      const extra = Object.keys(e).filter(k => !EMPLOYER_KEYS.has(k));
      if (extra.length) problems.push(`${where} has unknown key(s): ${extra.join(', ')}`);
      if (e.ref !== undefined) {
        if (typeof e.ref !== 'string' || !known.has(e.ref.toLowerCase())) {
          problems.push(`${where}.ref ${JSON.stringify(e.ref)} is not in the employer catalogue. Known: ${names.join(', ') || '(none)'}`);
        }
      } else {
        if (!EMPLOYER_TYPES.includes(e.type)) problems.push(`${where}.type must be one of: ${EMPLOYER_TYPES.join(', ')}`);
        if (typeof e.slug !== 'string' || !SLUG_RE.test(e.slug)) problems.push(`${where}.slug must match ${SLUG_RE}`);
        if (typeof e.company !== 'string' || !e.company.trim()) problems.push(`${where}.company must be a non-empty string`);
      }
      if (badLocation(e)) problems.push(`${where}.location must be a non-empty string`);
      if (badAll(e)) problems.push(`${where}.allInMarket must be a boolean`);
    });
  } catch (err) {
    problems.push(`search.employers could not be validated: ${err.message}`);
  }
  return problems;
}

/** Returns problem strings for the profile commute block. Never throws. */
function validateCommute(profile) {
  const v = profile && profile.commute && profile.commute.requireStreetAddress;
  if (v !== undefined && typeof v !== 'boolean') {
    return [`commute.requireStreetAddress must be a boolean (got ${JSON.stringify(v)})`];
  }
  return [];
}

module.exports = {
  EMPLOYER_TYPES, SLUG_RE, EMPLOYER_KEYS, loadEmployerCatalogue, validateEmployers, validateCommute,
  validateFilterOptions,
  ROOT, APPLICANTS_DIR, TEMPLATE_DIR, ACTIVE_FILE, ROOT_ENV_FILE, ID_RE, DEFAULT_CDP_PORT,
  listApplicants, readActiveFile, takeApplicantFlag, resolveApplicantId,
  applicantPaths, loadProfile, loadEnv, cdpPort, cdpUrl, resumePath, localDate,
};
