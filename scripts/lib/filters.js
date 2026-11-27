/**
 * Screening filter registry. Every scripts/filters/<id>.js (except files
 * starting with "_") is a filter; see scripts/filters/_template.js.
 * Applicants opt in with profile.search.filters = ['<id>', ...].
 * scripts/screen_jobs.js runs them.
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'filters');
let cache = null;

function load() {
  if (cache) return cache;
  cache = new Map();
  if (!fs.existsSync(DIR)) return cache;
  for (const file of fs.readdirSync(DIR).filter(f => f.endsWith('.js') && !f.startsWith('_')).sort()) {
    const mod = require(path.join(DIR, file));
    const missing = ['id', 'name', 'classify'].filter(k => mod[k] === undefined);
    if (missing.length) throw new Error(`Filter "${mod.id || file}" (scripts/filters/${file}) is missing: ${missing.join(', ')}. See scripts/filters/_template.js`);
    if (mod.buckets !== undefined) throw new Error(`Filter "${mod.id}" (scripts/filters/${file}) declares "buckets", which is no longer supported. Return { verdict, evidence } from classify instead. See scripts/filters/_template.js`);
    if (mod.hints !== undefined && (typeof mod.hints !== 'object' || mod.hints === null ||
        Object.entries(mod.hints).some(([k, v]) => !['flagged', 'unverified'].includes(k) || typeof v !== 'string'))) {
      throw new Error(`Filter "${mod.id}" (scripts/filters/${file}): hints must be { flagged: '<sentence>', unverified: '<sentence>' }. See scripts/filters/_template.js`);
    }
    if (`${mod.id}.js` !== file) throw new Error(`scripts/filters/${file}: id "${mod.id}" must match the file name`);
    cache.set(mod.id, mod);
  }
  return cache;
}

const list = () => [...load().values()];
const ids = () => [...load().keys()];

function get(id) {
  const f = load().get(id);
  if (!f) throw new Error(`Unknown filter "${id}". Available: ${ids().join(', ') || '(none)'}`);
  return f;
}

/** Filters this applicant opted into (profile.search.filters). Default: none. */
function enabledFor(profile) {
  const want = (profile && profile.search && profile.search.filters) || [];
  return want.map(get);
}

const VERDICTS = ['clear', 'flagged', 'unverified'];

/**
 * Validate one filter's classify() result and return it as { verdict, evidence }.
 * The old { bucket, signals } shape is rejected, not converted.
 */
function toVerdict(filterModule, rawResult) {
  if (!rawResult || !VERDICTS.includes(rawResult.verdict)) {
    const id = (filterModule && filterModule.id) || '(unknown)';
    throw new Error(`Filter "${id}" must return { verdict: 'clear'|'flagged'|'unverified', evidence: [...] }. See scripts/filters/_template.js`);
  }
  return { verdict: rawResult.verdict, evidence: Array.isArray(rawResult.evidence) ? rawResult.evidence : [] };
}

module.exports = { DIR, list, ids, get, enabledFor, toVerdict };
