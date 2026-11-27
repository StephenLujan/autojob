/**
 * Which employer application system (ATS) a URL belongs to, and the one
 * steering doc to read for it (.kiro/steering/ats-<id>.md).
 *
 *   forUrl(url) -> { id, type, doc, unfamiliar }
 *     - a job board's own host (Indeed, MWEJobs, ...): that board's board-<id>.md
 *     - a known ATS host: its ats-<id>.md
 *     - anything else: id 'unknown', ats-unknown.md, unfamiliar: true
 *   docFor(type) -> the doc for an ATS type name ('Workday', 'Phenom', ...), or null
 *
 * Phenom sites run on the employer's own domain, so Phenom can't be told from
 * the URL: it is accepted only as an explicit type. Ashby has no playbook of its
 * own; it uses ats-unknown.md. A new ATS gets a row here and its own ats-<id>.md.
 */
const Boards = require('./boards');

const DOCS_DIR = '.kiro/steering';
const UNKNOWN_DOC = `${DOCS_DIR}/ats-unknown.md`;
const hostIs = (h, ...domains) => domains.some(d => h === d || h.endsWith(`.${d}`));

// Ordered: the first match wins.
const TABLE = [
  { id: 'workday', type: 'Workday', test: (h) => hostIs(h, 'myworkdayjobs.com', 'myworkdaysite.com') || /(^|\.)wd([1-9]|1[0-2])\.myworkday\.com$/.test(h) },
  { id: 'icims', type: 'iCIMS', test: (h) => hostIs(h, 'icims.com') },
  { id: 'lever', type: 'Lever', test: (h) => h === 'jobs.lever.co' || h === 'jobs.eu.lever.co' },
  { id: 'eightfold', type: 'Eightfold', test: (h) => hostIs(h, 'eightfold.ai') || /^hiring\.[^.]+\.edu$/.test(h) },
  { id: 'jobaps', type: 'JobAps', test: (h) => hostIs(h, 'jobapscloud.com') },
  { id: 'greenhouse', type: 'Greenhouse', test: (h, u) => hostIs(h, 'greenhouse.io') || u.searchParams.has('gh_jid') },
  { id: 'talemetry', type: 'Talemetry', test: (h) => hostIs(h, 'ttcportals.com', 'talemetry.com') },
  { id: 'paylocity', type: 'Paylocity', test: (h) => hostIs(h, 'recruiting.paylocity.com') },
  { id: 'smartrecruiters', type: 'SmartRecruiters', test: (h) => hostIs(h, 'smartrecruiters.com') },
  { id: 'pinpoint', type: 'Pinpoint', test: (h) => hostIs(h, 'pinpointhq.com') },
  { id: 'ashby', type: 'Ashby', doc: UNKNOWN_DOC, test: (h) => hostIs(h, 'ashbyhq.com') },
];
// Types that can't be detected from a URL, accepted only when named with --ats-type.
const BY_TYPE_ONLY = [{ id: 'phenom', type: 'Phenom' }];

const docOf = row => row.doc || `${DOCS_DIR}/ats-${row.id}.md`;

function parse(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
}

/** The host of a URL (lowercase), or ''. */
function hostOf(url) { const u = parse(url); return u ? u.hostname.toLowerCase() : ''; }

/** { id, type, doc, unfamiliar } for an application page URL. */
function forUrl(url) {
  const u = parse(url);
  if (!u) return { id: 'unknown', type: null, doc: UNKNOWN_DOC, unfamiliar: true };
  const h = u.hostname.toLowerCase();
  const board = Boards.forUrl(url);
  if (board && board.kind !== 'feed') return { id: board.id, type: board.name, doc: `${DOCS_DIR}/board-${board.id}.md`, unfamiliar: false, board: true };
  const row = TABLE.find(r => r.test(h, u));
  if (row) return { id: row.id, type: row.type, doc: docOf(row), unfamiliar: false };
  return { id: 'unknown', type: null, doc: UNKNOWN_DOC, unfamiliar: true };
}

/** The doc for an ATS type name (case-insensitive), a board id or name, or null when there is none. */
function docFor(type) {
  const t = String(type || '').trim().toLowerCase();
  if (!t) return null;
  const row = [...TABLE, ...BY_TYPE_ONLY].find(r => r.type.toLowerCase() === t || r.id === t);
  if (row) return docOf(row);
  const board = Boards.all().filter(b => (b.kind || 'browser') === 'browser').find(b => b.id === t || b.name.toLowerCase() === t);
  if (board) return `${DOCS_DIR}/board-${board.id}.md`;
  if (t === 'unknown') return UNKNOWN_DOC;
  return null;
}

/** Every doc forUrl or docFor can name (for the "every doc exists" test). */
function allDocs() {
  return [...new Set([...TABLE, ...BY_TYPE_ONLY].map(docOf).concat(UNKNOWN_DOC))];
}

/**
 * The ats fields for `jobs.js set|annotate --ats-url/--ats-type/--req-id`.
 * A detected URL sets the type itself (a conflicting --ats-type is an error); an
 * undetected URL takes the given type. An undetected URL is marked unfamiliar,
 * with a `check` the agent does before typing identity data, unless the type is
 * one a URL can't show (Phenom, BY_TYPE_ONLY): a URL-detectable type such as
 * Workday on a host that didn't match it is exactly what the check is for.
 * -> { ats?, read?, check? } or { error }.
 */
function fromFlags({ type, url, reqId } = {}, job = {}) {
  const ats = {};
  let read = null, check = null;
  if (url) {
    const d = forUrl(url);
    ats.url = url;
    if (!d.unfamiliar) {
      const given = String(type || '').trim().toLowerCase();
      if (given && given !== d.type.toLowerCase() && given !== d.id) return { error: `The URL is a ${d.type} site; leave --ats-type out.` };
      ats.type = d.type;
      ats.unfamiliar = false;
      read = d.doc;
    } else {
      if (type) ats.type = type;
      const doc = docFor(type);
      const t = String(type || '').trim().toLowerCase();
      const byTypeOnly = !!t && BY_TYPE_ONLY.some(r => r.type.toLowerCase() === t || r.id === t);
      ats.unfamiliar = !byTypeOnly;
      read = doc || UNKNOWN_DOC;
      if (ats.unfamiliar && job.siteConfirmed !== 'yes') {
        const host = hostOf(url) || url;
        check = `Unfamiliar application site ${host}${doc ? `: the host is not a known ${type} site` : ''}. Before typing identity data, confirm with the applicant that this is ` +
          `${job.company || 'the employer'}'s real application site, then run jobs.js annotate ${job.jobId || '<jobId>'} --site-confirmed yes.`;
      }
    }
  } else if (type) {
    ats.type = type;
    read = docFor(type) || UNKNOWN_DOC;
  }
  if (reqId) ats.reqId = reqId;
  return { ...(Object.keys(ats).length ? { ats } : {}), ...(read ? { read } : {}), ...(check ? { check } : {}) };
}

module.exports = { TABLE, BY_TYPE_ONLY, UNKNOWN_DOC, hostOf, forUrl, docFor, allDocs, fromFlags };
