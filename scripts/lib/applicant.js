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
const DEFAULT_CDP_PORT = 9300; // first port `applicant.js new` tries; away from Chrome's usual 9222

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
    guardDir: path.join(dir, 'guard'),                 // per-board pacing, budget, wall and login state (lib/guards.js)
    answersDir: path.join(jobsDir, 'answers'),
    plansDir: path.join(jobsDir, 'plans'),
    fixturesStaging: path.join(dir, 'fixtures-staging'),
    cdpLock: path.join(dir, 'cdp.lock'),               // one browser script at a time (lib/locks.js)
    jobsLock: path.join(jobsDir, 'jobs.json.lock'),    // one jobs.json writer at a time
    routeCache: path.join(jobsDir, 'route-cache.json'),
    setupState: path.join(dir, 'setup-state.json'),
  };
}

/**
 * Owner-only access: 700 on the applicant folder, 600 on .env and private.js.
 * Each chmod is best-effort (a missing file or a filesystem without modes is fine).
 * On Windows, chmod doesn't change folder ACLs; applicant.js prints an icacls command instead.
 */
function restrictPermissions(dir) {
  try { fs.chmodSync(dir, 0o700); } catch {}
  for (const name of ['.env', 'private.js']) {
    try { fs.chmodSync(path.join(dir, name), 0o600); } catch {}
  }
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

/** Arrays that gaps() walks (full dotted path). Other arrays are left alone. */
const SKILLS_LANGUAGES_ARRAY_PATHS = ['skills.paid', 'skills.other', 'languages'];
/** Optional leaves: a null here is not a gap. Indices are normalised to [i]. */
const OPTIONAL_LEAF_PATHS = ['skills.other[i].note', 'languages[i].certificate'];

/** Walk the profile and collect 'TODO' strings and null values by dotted path. */
function gaps(obj, prefix = '', acc = { todo: [], unknown: [] }) {
  for (const [k, v] of Object.entries(obj || {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v === null) {
      if (!OPTIONAL_LEAF_PATHS.includes(p.replace(/\[\d+\]/g, '[i]'))) acc.unknown.push(p);
    } else if (typeof v === 'string' && /\bTODO\b/.test(v)) acc.todo.push(p);
    else if (Array.isArray(v)) {
      if (SKILLS_LANGUAGES_ARRAY_PATHS.includes(p)) {
        v.forEach((entry, i) => { if (isPlainObject(entry)) gaps(entry, `${p}[${i}]`, acc); });
      }
    } else if (v && typeof v === 'object') gaps(v, p, acc);
  }
  return acc;
}

const LAST_USED_RE = /^\d{4}(-\d{2})?$/; // YYYY or YYYY-MM

/** Returns problem strings for the skills block and the legacy skills shape. Never throws; only reads profile. */
function validateSkills(profile) {
  const problems = [];
  const skills = profile && profile.skills;

  const legacyKeys = [];
  if (Array.isArray(skills)) legacyKeys.push('skills (array)');
  if (profile && Object.prototype.hasOwnProperty.call(profile, 'experienceYears')) legacyKeys.push('experienceYears');
  if (legacyKeys.length) {
    problems.push(
      `Legacy skills shape found: ${legacyKeys.join(', ')}. Re-derive skills: { paid, other } from ` +
      `resume.md and workHistory (see the skills step of applicant-setup.md), then delete experienceYears. ` +
      `Ask the applicant when the paid/other split is unclear. This is not done automatically.`
    );
    return problems;
  }

  if (skills === null || skills === undefined) return problems;

  if (typeof skills !== 'object') {
    problems.push(`skills must be an object { paid, other }, got ${typeof skills}: ${JSON.stringify(skills)}`);
    return problems;
  }

  for (const key of ['paid', 'other']) {
    const list = skills[key];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) { problems.push(`skills.${key} must be an array`); continue; }
    list.forEach((entry, i) => {
      const where = `skills.${key}[${i}]`;
      if (!isPlainObject(entry)) { problems.push(`${where} must be an object`); return; }
      if (typeof entry.name !== 'string' || !entry.name.trim()) problems.push(`${where}.name must be a non-empty string`);
      if (key === 'paid') {
        if (entry.years !== null && !(typeof entry.years === 'number' && Number.isFinite(entry.years) && entry.years >= 0)) {
          problems.push(`${where}.years must be a non-negative number or null`);
        }
        if (entry.lastUsed !== null && entry.lastUsed !== 'present' &&
            !(typeof entry.lastUsed === 'string' && LAST_USED_RE.test(entry.lastUsed))) {
          problems.push(`${where}.lastUsed must be null, 'present', 'YYYY', or 'YYYY-MM'`);
        }
      } else if (entry.note !== undefined && entry.note !== null &&
                 !(typeof entry.note === 'string' && entry.note.length <= 120)) {
        problems.push(`${where}.note must be absent, null, or a string of at most 120 characters`);
      }
    });
  }
  return problems;
}

const WORK_AUTH_STATUSES = ['authorized', 'needs-sponsorship', 'eligible-not-authorized'];
const WORK_AUTH_EXPECTED = {
  'authorized': { workAuthorized: true, requiresSponsorship: false },
  'needs-sponsorship': { workAuthorized: true, requiresSponsorship: true },
  'eligible-not-authorized': { workAuthorized: false, requiresSponsorship: true },
};

/** Returns problem strings when answers.workAuthStatus disagrees with the auth booleans. Pure: no fs, no network. */
function validateWorkAuth(profile) {
  const problems = [];
  const answers = (profile && profile.answers) || {};
  const status = answers.workAuthStatus;
  if (status === null || status === undefined) return problems;
  if (!WORK_AUTH_STATUSES.includes(status)) {
    problems.push(`answers.workAuthStatus must be one of: ${WORK_AUTH_STATUSES.join(', ')} (or null)`);
    return problems;
  }
  const expected = WORK_AUTH_EXPECTED[status];
  for (const key of ['workAuthorized', 'requiresSponsorship']) {
    const actual = answers[key];
    if (actual === null || actual === undefined) continue;
    if (actual !== expected[key]) {
      problems.push(
        `answers.workAuthStatus is "${status}", which expects ${key}: ${expected[key]}, but answers.${key} is ${actual}`
      );
    }
  }
  return problems;
}

/**
 * Returns problem strings for policies.dailyPageBudget. Absent or null is fine; otherwise an
 * object whose keys are browser board ids and whose values are positive integers. Never throws.
 */
function validateDailyPageBudget(profile) {
  const v = profile && profile.policies && profile.policies.dailyPageBudget;
  if (v === undefined || v === null) return [];
  if (!isPlainObject(v)) return ['policies.dailyPageBudget must be an object like { indeed: 150, mwejobs: 300 }'];
  let ids = [];
  try { ids = require('./boards').browserBoards().map(b => b.id); } catch {}
  const problems = [];
  for (const [id, n] of Object.entries(v)) {
    if (!ids.includes(id)) problems.push(`policies.dailyPageBudget has unknown board "${id}" (browser boards: ${ids.join(', ') || '(none)'})`);
    if (!Number.isInteger(n) || n <= 0) problems.push(`policies.dailyPageBudget.${id} must be a positive whole number (got ${JSON.stringify(n)})`);
  }
  return problems;
}

const LANGUAGE_LEVELS = ['basic', 'conversational', 'fluent'];

/** Returns problem strings for profile.languages. Pure: no fs, no network. */
function validateLanguages(profile) {
  const problems = [];
  const languages = profile && profile.languages;
  if (languages === undefined || languages === null) return problems;
  if (!Array.isArray(languages)) { problems.push('languages must be an array'); return problems; }

  languages.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object') { problems.push(`languages[${i}] must be an object`); return; }
    if (typeof entry.language !== 'string' || !entry.language.trim()) {
      problems.push(`languages[${i}].language must be a non-empty string`);
    }
    const type = entry.type;
    if (type === null || type === undefined) return; // null type is reported by gaps()
    if (type === 'certified') {
      if (typeof entry.certificate !== 'string' || !entry.certificate.trim()) problems.push(`languages[${i}].certificate must be a non-empty string`);
      if (typeof entry.level !== 'string' || !entry.level.trim()) problems.push(`languages[${i}].level must be a non-empty string`);
    } else if (type === 'self-assessed') {
      if (!LANGUAGE_LEVELS.includes(entry.level)) problems.push(`languages[${i}].level must be one of: ${LANGUAGE_LEVELS.join(', ')}`);
      if (Object.prototype.hasOwnProperty.call(entry, 'certificate')) problems.push(`languages[${i}].certificate must be absent for a self-assessed entry`);
    } else {
      problems.push(`languages[${i}].type must be 'certified', 'self-assessed', or null`);
    }
  });
  return problems;
}

module.exports = {
  validateDailyPageBudget,
  validateLanguages, LANGUAGE_LEVELS,
  validateWorkAuth, WORK_AUTH_STATUSES, WORK_AUTH_EXPECTED,
  validateSkills, LAST_USED_RE,
  gaps, SKILLS_LANGUAGES_ARRAY_PATHS, OPTIONAL_LEAF_PATHS,
  EMPLOYER_TYPES, SLUG_RE, EMPLOYER_KEYS, loadEmployerCatalogue, validateEmployers, validateCommute,
  validateFilterOptions,
  ROOT, APPLICANTS_DIR, TEMPLATE_DIR, ACTIVE_FILE, ROOT_ENV_FILE, ID_RE, DEFAULT_CDP_PORT,
  listApplicants, readActiveFile, takeApplicantFlag, resolveApplicantId,
  applicantPaths, restrictPermissions, loadProfile, loadEnv, cdpPort, cdpUrl, resumePath, localDate,
};
