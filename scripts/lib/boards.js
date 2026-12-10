/**
 * Job board registry. Every scripts/boards/<id>.js (except files starting with
 * "_") is a board module; see scripts/boards/_template.js for the interface.
 * Adding a board = adding one module + one steering doc (.kiro/steering/board-<id>.md).
 */
const fs = require('fs');
const path = require('path');
const BoardSteps = require('./boardsteps');

const DIR = path.join(__dirname, '..', 'boards');
const REQUIRED_BROWSER = ['id', 'name', 'hosts', 'accountUrl', 'jobUrl', 'extractCards'];
const REQUIRED_FEED = ['id', 'name', 'hosts', 'fetch'];
const REQUIRED = REQUIRED_BROWSER; // kept for existing importers
const DEFAULTS = {
  searchUrl: null,             // fn({query, location, radiusMiles}) -> results URL. Either this or searchFormUrl.
  searchFormUrl: null,         // boards whose results can't be deep-linked: open this form, fill it per the board doc
  loginUrl: null,              // where to sign in, when it differs from accountUrl
  signedOutUrl: null,          // RegExp: URL after visiting accountUrl means "not signed in"
  signedIn: null,              // in-page fn -> true | false | null (unknown); checked after visiting accountUrl
  showsIdentity: false,        // the signed-in account page shows the applicant's name or email (pw.js session identity)
  nextPageSelector: null,      // CSS for the results "next page" control
  healthCheck: null,           // in-page fn on the signed-in account page -> { ok, missing: [selectors] };
                               // ok false means the layout changed (start.js stop 'layout-changed', exit 4)
  noResultsText: null,         // RegExp: page text of a search with no matching jobs. Zero cards without
                               // it (and without a wall) is stop 'layout-changed' in pw.js extractJobs
  blockedText: /verify you are human|unusual traffic|access denied|just a moment/i,
  expiredText: /no longer (?:available|accepting applications)|this job has expired|job (?:is )?closed/i,
  pageDelayMs: [4000, 8000],   // pause between page loads, across separate script calls (lib/guards.js)
  settleMs: 2000,              // wait after navigation before reading the page
  wallCooldownMs: 900000,      // pause after the first wall of the day (15 min); doubles with each further wall
  wallCooldownMaxMs: 14400000, // cap on that pause (4 h)
  batchStopAfterWalls: null,   // after this many walls in a local day, batch scripts (resolve_addresses.js,
                               // verify_shortlist.js) load no more of this board's pages until midnight; null = no limit
  dailyPageBudget: 150,        // page loads per applicant per day; policies.dailyPageBudget overrides
  loginFailedText: null,       // RegExp: page text after a failed sign-in (blocks fillSecret there for 24 h)
  submitSelectors: [],         // CSS selectors every click action refuses as a final Submit (use pw.js submit)
  successText: null,           // RegExp on page body: a successful submission (pw.js submit looksSubmitted)
  successUrl: null,            // RegExp on the URL after Submit: a successful submission
  applyControlSelector: null,  // CSS to wait for before applyType() runs
  applyType: null,             // in-page fn -> { type, texts }
  nativeIdFromUrl: null,       // node fn (url) -> board-native id | null; optional, enables `pw.js read` posting-text auto-save
  addressFromText: null,       // node fn (text, cityHint) -> street address | null
  actions: {},                 // { name: { description, run: in-page fn(arg), waitForNavigation } } or
                               // { name: { description, args, steps: [...] } } (lib/boardsteps.js) for `pw.js boardAction`
  searchAction: null,          // name of a steps action that `pw.js search <board> "<title>" "<location>"` runs
  afterApply: [],              // [{ id, label }] follow-ups every job from this board needs once applied
  hidden: false,               // true: left out of board listings and the default board list (practice board)
  // The board's terms of use, as a person read them: { url, reviewed: 'YYYY-MM-DD', permitted: '<what
  // automated use the terms allow>' }. Filled by a person, never by an agent. Until `reviewed` is set,
  // applicant.js show and start.js list the board under notes.
  terms: { url: null, reviewed: null, permitted: null },
};

// Feed boards have no browser pages; these inert values keep browser-only code paths safe.
const FEED_DEFAULTS = {
  accountUrl: null, searchUrl: null, searchFormUrl: null, extractCards: null,
  jobUrl: () => '',
};

let cache = null;

/** Validate [{ file, mod }] and build the id -> board Map. */
function buildRegistry(entries) {
  const map = new Map();
  for (const { file, mod } of entries) {
    const kind = mod.kind || 'browser';
    const required = kind === 'feed' ? REQUIRED_FEED : REQUIRED_BROWSER;
    const missing = required.filter(k => mod[k] === undefined);
    if (missing.length) throw new Error(`scripts/boards/${file} is missing: ${missing.join(', ')}`);
    if (`${mod.id}.js` !== file) throw new Error(`scripts/boards/${file}: id "${mod.id}" must match the file name`);
    if (!/^[a-z0-9-]+$/.test(mod.id)) throw new Error(`scripts/boards/${file}: id must be lowercase letters, digits, hyphens`);
    if (kind === 'browser' && !mod.searchUrl && !mod.searchFormUrl) throw new Error(`scripts/boards/${file} needs searchUrl or searchFormUrl`);
    const board = kind === 'feed' ? { ...DEFAULTS, ...FEED_DEFAULTS, ...mod } : { ...DEFAULTS, ...mod };
    for (const [name, act] of Object.entries(board.actions || {})) {
      if (!act || !act.steps) continue;
      const errs = BoardSteps.validateAction(act, board);
      if (errs.length) throw new Error(`scripts/boards/${file}: action "${name}": ${errs.join('; ')}`);
    }
    if (board.searchAction && !((board.actions || {})[board.searchAction] || {}).steps) {
      throw new Error(`scripts/boards/${file}: searchAction "${board.searchAction}" is not an action with steps`);
    }
    map.set(mod.id, board);
  }
  return map;
}

function load() {
  if (cache) return cache;
  const entries = fs.readdirSync(DIR).filter(f => f.endsWith('.js') && !f.startsWith('_')).sort()
    .map(file => ({ file, mod: require(path.join(DIR, file)) }));
  cache = buildRegistry(entries);
  return cache;
}

// Hidden boards (hidden: true, e.g. the local practice board) are left out of every listing
// and of the enabledIds() default; get(), has(), forUrl() and an explicit search.boards find them.
const all = () => [...load().values()];
const list = () => all().filter(b => !b.hidden);
const ids = () => list().map(b => b.id);
const has = id => load().has(id);

function get(id) {
  const b = load().get(id);
  if (!b) throw new Error(`Unknown job board "${id}". Available: ${ids().join(', ')}`);
  return b;
}

const feedBoards = () => list().filter(b => b.kind === 'feed');
const browserBoards = () => list().filter(b => (b.kind || 'browser') === 'browser');

/** Like get(id), but refuses feed boards, which are not driven through the browser. */
function getBrowser(id) {
  const b = get(id);
  if (b.kind === 'feed') throw new Error(`${id} is a feed board; it is fetched with scripts/fetch_feeds.js, not the browser`);
  return b;
}

/** The board a URL belongs to, by host suffix (www.indeed.com -> indeed), or null. */
function forUrl(url) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  return all().find(b => b.hosts.some(h => host === h || host.endsWith(`.${h}`))) || null;
}

/**
 * Can a script open this job's page again from its stored id? False for a board whose
 * jobUrl() returns null (e.g. MWEJobs: its stored links don't last). Feed boards return ''
 * and stay true; an unknown board stays true, so callers reach their existing error path.
 */
function revisitable(job) {
  try { return get(job.board).jobUrl(job.nativeId) !== null; } catch { return true; }
}

/** True once a person recorded when they read the board's terms of use. */
const termsReviewed = board => !!(board && board.terms && board.terms.reviewed);

/** Boards this applicant searches (profile.search.boards), defaulting to every board. */
function enabledIds(profile) {
  const want = profile && profile.search && profile.search.boards;
  const browserIds = all().filter(b => (b.kind || 'browser') === 'browser').map(b => b.id);
  return (Array.isArray(want) && want.length ? want : browserBoards().map(b => b.id)).filter(id => browserIds.includes(id));
}

function enabledFor(profile) {
  return enabledIds(profile).map(get);
}

module.exports = {
  DIR, REQUIRED, REQUIRED_BROWSER, REQUIRED_FEED, FEED_DEFAULTS,
  buildRegistry, all, list, ids, has, get, getBrowser, feedBoards, browserBoards, forUrl, enabledIds, enabledFor, termsReviewed, revisitable,
};
