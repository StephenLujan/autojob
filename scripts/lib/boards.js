/**
 * Job board registry. Every scripts/boards/<id>.js (except files starting with
 * "_") is a board module; see scripts/boards/_template.js for the interface.
 * Adding a board = adding one module + one steering doc (.kiro/steering/board-<id>.md).
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'boards');
const REQUIRED = ['id', 'name', 'hosts', 'accountUrl', 'jobUrl', 'extractCards'];
const DEFAULTS = {
  searchUrl: null,             // fn({query, location, radiusMiles}) -> results URL. Either this or searchFormUrl.
  searchFormUrl: null,         // boards whose results can't be deep-linked: open this form, fill it per the board doc
  loginUrl: null,              // where to sign in, when it differs from accountUrl
  signedOutUrl: null,          // RegExp: URL after visiting accountUrl means "not signed in"
  signedIn: null,              // in-page fn -> true | false | null (unknown); checked after visiting accountUrl
  nextPageSelector: null,      // CSS for the results "next page" control
  blockedText: /verify you are human|unusual traffic|access denied|just a moment/i,
  expiredText: /no longer (?:available|accepting applications)|this job has expired|job (?:is )?closed/i,
  pageDelayMs: [4000, 8000],   // pause between job-page loads in batch scripts
  settleMs: 2000,              // wait after navigation before reading the page
  applyControlSelector: null,  // CSS to wait for before applyType() runs
  applyType: null,             // in-page fn -> { type, texts }
  nativeIdFromUrl: null,       // node fn (url) -> board-native id | null; optional, enables `pw.js read` posting-text auto-save
  addressFromText: null,       // node fn (text, cityHint) -> street address | null
  actions: {},                 // { name: { description, run: in-page fn(arg), waitForNavigation } } for `pw.js boardAction`
  afterApply: [],              // [{ id, label }] follow-ups every job from this board needs once applied
};

let cache = null;

function load() {
  if (cache) return cache;
  cache = new Map();
  for (const file of fs.readdirSync(DIR).filter(f => f.endsWith('.js') && !f.startsWith('_')).sort()) {
    const mod = require(path.join(DIR, file));
    const missing = REQUIRED.filter(k => mod[k] === undefined);
    if (missing.length) throw new Error(`scripts/boards/${file} is missing: ${missing.join(', ')}`);
    if (`${mod.id}.js` !== file) throw new Error(`scripts/boards/${file}: id "${mod.id}" must match the file name`);
    if (!/^[a-z0-9-]+$/.test(mod.id)) throw new Error(`scripts/boards/${file}: id must be lowercase letters, digits, hyphens`);
    if (!mod.searchUrl && !mod.searchFormUrl) throw new Error(`scripts/boards/${file} needs searchUrl or searchFormUrl`);
    cache.set(mod.id, { ...DEFAULTS, ...mod });
  }
  return cache;
}

const list = () => [...load().values()];
const ids = () => [...load().keys()];

function get(id) {
  const b = load().get(id);
  if (!b) throw new Error(`Unknown job board "${id}". Available: ${ids().join(', ')}`);
  return b;
}

/** The board a URL belongs to, by host suffix (www.indeed.com -> indeed), or null. */
function forUrl(url) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  return list().find(b => b.hosts.some(h => host === h || host.endsWith(`.${h}`))) || null;
}

/** Boards this applicant searches (profile.search.boards), defaulting to every board. */
function enabledIds(profile) {
  const want = profile && profile.search && profile.search.boards;
  return Array.isArray(want) && want.length ? want : ids();
}

function enabledFor(profile) {
  return enabledIds(profile).map(get);
}

module.exports = { DIR, REQUIRED, list, ids, get, forUrl, enabledIds, enabledFor };
