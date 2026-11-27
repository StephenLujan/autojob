/**
 * Loads scripts/filters/data/gig-companies.json on first use, validates its
 * shape, and exposes the matching primitives shared by the gig/spam filters
 * (ai-training-gig, gig-marketplace, recruiter-spam).
 * Nothing is read at require time. A broken data file is a maintainer mistake,
 * so validation throws instead of returning a per-job result.
 *
 * Tests can point the loader at a fixture by assigning
 * `require('./gig-data').DATA_PATH = <path>`; the cache is keyed by path.
 */
const fs = require('fs');
const path = require('path');

const DATA_PATH = path.join(__dirname, '..', 'filters', 'data', 'gig-companies.json');
const DATA_LABEL = 'scripts/filters/data/gig-companies.json';
const FILTER_IDS = ['ai-training-gig', 'gig-marketplace', 'recruiter-spam'];

/** Matches a plain space, plain hyphen, escaped hyphen ("\-") or non-breaking space, one or more times. */
const SEP = '(?:\\\\-|[\\s-])+';

/** Lowercase, trim, strip punctuation, strip one trailing Inc/LLC/Ltd/Corp. */
function normalizeCompany(name) {
  let s = String(name == null ? '' : name).toLowerCase();
  s = s.replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  return s.replace(/(?:^|\s)(?:inc|llc|ltd|corp)$/, '').trim();
}

/** True if both names normalize to the same non-empty string. */
function sameCompany(jobCompany, companyName) {
  const a = normalizeCompany(jobCompany);
  return a !== '' && a === normalizeCompany(companyName);
}

/** Replace each unescaped run of spaces/hyphens outside a character class with SEP. */
function transformSeparators(source) {
  let out = '';
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      out += ch + (i + 1 < source.length ? source[i + 1] : '');
      i++;
    } else if (inClass) {
      if (ch === ']') inClass = false;
      out += ch;
    } else if (ch === '[') {
      inClass = true;
      out += ch;
    } else if (ch === ' ' || ch === '-') {
      while (i + 1 < source.length && (source[i + 1] === ' ' || source[i + 1] === '-')) i++;
      out += SEP;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Build a case-insensitive RegExp from a phrase source string. This is the one
 * separator mechanism: runs of plain spaces/hyphens outside character classes
 * (and not preceded by a backslash) match a space, hyphen, "\-" or U+00A0.
 */
function compilePhrase(source, filterId) {
  try {
    return new RegExp(transformSeparators(String(source)), 'i');
  } catch (e) {
    throw new Error(`Invalid millPhrases entry "${source}" for filter "${filterId}"`);
  }
}

function fail(problem) {
  return new Error(`${DATA_LABEL}: ${problem}`);
}

function parseAndValidate(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw fail(e.code === 'ENOENT' ? `file not found at ${file}` : `cannot read ${file} (${e.message})`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw fail(`invalid JSON (${e.message})`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw fail('top level must be an object keyed by filter id');
  const phrases = {};
  for (const id of FILTER_IDS) {
    const section = data[id];
    if (section === null || typeof section !== 'object' || Array.isArray(section)) throw fail(`missing section for filter "${id}"`);
    for (const key of ['denyCompanies', 'millPhrases']) {
      if (!Array.isArray(section[key])) throw fail(`missing list "${key}" for filter "${id}"`);
      for (const entry of section[key]) {
        if (typeof entry !== 'string') throw fail(`non-string entry in "${key}" for filter "${id}": ${JSON.stringify(entry)}`);
      }
    }
    try {
      phrases[id] = section.millPhrases.map(p => compilePhrase(p, id));
    } catch (e) {
      throw fail(e.message);
    }
  }
  return { data, phrases };
}

let cache = null; // { file, data, phrases }

/** Read, validate and cache the data file on first call. Returns the data keyed by filter id. */
function load() {
  const file = module.exports.DATA_PATH;
  if (!cache || cache.file !== file) cache = { file, ...parseAndValidate(file) };
  return cache.data;
}

/**
 * Effective denylist check. `options` is the filter's own options object
 * ({} when none). allowCompanies wins over denyCompanies and the data file.
 * An empty company is never denylisted.
 */
function isDenylisted(filterId, job, options) {
  const opts = options || {};
  const company = (job && job.company) || '';
  const data = load();
  if (!company || !String(company).trim()) return false;
  const allow = opts.allowCompanies || [];
  if (allow.some(n => sameCompany(company, n))) return false;
  const deny = [...data[filterId].denyCompanies, ...(opts.denyCompanies || [])];
  return deny.some(n => sameCompany(company, n));
}

/** First match across a filter's compiled millPhrases, or null. Match text comes from scannedText. */
function matchMillPhrase(filterId, scannedText) {
  load();
  const text = String(scannedText == null ? '' : scannedText);
  for (const re of cache.phrases[filterId]) {
    const m = re.exec(text);
    if (m) return m;
  }
  return null;
}

/** An amount or range with a unit, e.g. "$25/hr", "$20-$30 per hour", "$5 per task", "$500 per project". */
const PAY_STRUCTURE = /[$€£]\s?\d[\d,]*(?:\.\d+)?(?:\s?[-\u2013]\s?[$€£]?\d[\d,]*(?:\.\d+)?)?\s*(?:\/|per\s)\s*(?:hr|hour|task|project|item|word)\b/i;

/** First Clear_Pay_Structure match in scannedText, or null. */
function matchPayStructure(scannedText) {
  return PAY_STRUCTURE.exec(String(scannedText == null ? '' : scannedText));
}

/** First match across an array of RegExps, or null. */
function matchAny(patterns, scannedText) {
  const text = String(scannedText == null ? '' : scannedText);
  for (const re of patterns || []) {
    const m = re.exec(text);
    if (m) return m;
  }
  return null;
}

/**
 * Requirement 3 ladder shared by the three gig/spam filters.
 * gigWordingPatterns are RegExps (built with compilePhrase); gigRuleName is
 * the evidence `rule` for a gig-wording hit.
 */
function decide(filterId, input, gigWordingPatterns, gigRuleName) {
  const { job, scannedText, cardOnly, truncated } = input;
  const options = input.options || {};
  const denied = isDenylisted(filterId, job, options);
  const mill = matchMillPhrase(filterId, scannedText);
  const gig = matchAny(gigWordingPatterns, scannedText);
  const pay = mill || gig ? matchPayStructure(scannedText) : null;

  const evidence = [];
  if (denied) evidence.push({ quote: job.company, rule: 'denylisted-company', field: 'company' });
  if (mill) evidence.push({ quote: mill[0], rule: 'strong-mill-wording' });
  if (gig) evidence.push({ quote: gig[0], rule: gigRuleName });
  if (pay) evidence.push({ quote: pay[0], rule: 'clear-pay-structure' });

  if (denied || (mill && !pay)) return { verdict: 'flagged', evidence };
  if (mill || gig) return { verdict: 'unverified', evidence };
  return { verdict: cardOnly || truncated ? 'unverified' : 'clear', evidence: [] };
}

module.exports = {
  normalizeCompany, sameCompany, compilePhrase, load, isDenylisted, matchMillPhrase,
  matchPayStructure, matchAny, decide, DATA_PATH,
};
