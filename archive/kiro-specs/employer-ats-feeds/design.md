# Design Document

## Overview

This feature adds a second, browser-free discovery path alongside the existing Chrome-driven board search: a standalone script, `scripts/fetch_feeds.js`, that reads the public job feeds of Greenhouse, Lever and Ashby for a list of employers the applicant configures in `profile.search.employers`, filters the results against the applicant's titles/locations/workplace settings, and merges the survivors into `jobs.json` through the existing `Job_Store.addJobs`.

Five pieces of code carry the work:

- `scripts/boards/greenhouse.js`, `scripts/boards/lever.js`, `scripts/boards/ashby.js` — three new board modules with `kind: 'feed'`, each exporting `fetch(query)`.
- `scripts/lib/boards.js` — gains `kind` handling: a `feed`-kind module skips the browser-field checks, gets `null`/no-op defaults for them, and is excluded from `enabledIds`/`enabledFor`. New `feedBoards()`, `browserBoards()`, `getBrowser(id)` (Requirement 1.15), and an injectable `buildRegistry(entries)` used by both `load()` and tests (Requirement 1.16).
- `scripts/fetch_feeds.js` — the new entry point. `getContext()` runs only under `require.main === module`; the work itself is the exported `runFeeds(ctx, { fetchImpl, catalogue })` (Requirement 2.14). It resolves the applicant, loads the employer catalogue, validates `profile.search.employers`, calls each Feed_Board's `fetch`, applies Market_Match, resolves an in-description street address, merges through `Job_Store.addJobs`, saves full descriptions through `Posting_Text_Store.save`, and prints one JSON summary.
- `scripts/lib/applicant.js` — gains `validateEmployers(profile, catalogue)`, `validateCommute(profile)` (Requirement 13.1), and a small employer-catalogue loader, all used by `fetch_feeds.js` and/or `applicant.js show`.
- `scripts/lib/commute.js` — gains the pure `destinationFor(job, boardKind, cfg)` and a `judge`-wrapping helper for the `city-centroid` and Strict_Mode paths, so `check_commute.js` and tests share one implementation (Requirements 6, 13).
- `scripts/check_commute.js` — gains the `city-centroid` precision path for Feed_Jobs with no address, and the Strict_Mode path for any job lacking Has_Street_Address, alongside the existing `street`/`zip-centroid` paths for browser-board jobs. `getContext()`/`main()` run only under `require.main === module`; `checkAndStore` and its helpers take the commute config and a `routeFn` parameter instead of calling the module-level `route()`/`fetch` directly (Requirement 13.16).
- `scripts/pw.js` — its board lookups (`session`, `search`, `extractJobs`, `nextPage`) switch from `Boards.get` to `Boards.getBrowser`; this is the only change to `pw.js` (Requirement 14.1).
- `scripts/jobs.js` — `commuteBadge` gains the `(city!)` badge and the `no street address` badge; `stats` gains a `noStreetAddress` counter.
- `scripts/resolve_addresses.js` — its default scope additionally includes a job holding a Strict_Rejection (Requirement 13.10), and it skips every Feed_Job outright, since a Feed_Job's `jobUrl` is `''` and there is no browser page to visit (Requirement 2 note below).

`scripts/lib/jobstore.js`'s merge logic is otherwise unchanged. `scripts/lib/postingtext.js` (from the `posting-text-screening` spec) is a dependency this feature calls but does not modify; that spec already defines the `feed` source and the size cap (its requirement 3.4), so this design makes no further change to it.

## Architecture

```
profile.search.employers (+ employer-catalogue.json)
        │
        ▼
scripts/fetch_feeds.js
   ├─ lib/applicant.js        validateEmployers(), loadEmployerCatalogue()
   ├─ lib/boards.js           feedBoards(), get(id)
   ├─ boards/greenhouse.js    fetch(query) -> Feed_Card[] | throws Feed_Error
   ├─ boards/lever.js         fetch(query) -> Feed_Card[] | throws Feed_Error
   ├─ boards/ashby.js         fetch(query) -> Feed_Card[] | throws Feed_Error
   ├─ (market match, in-process: title/location/workplace)
   ├─ lib/address.js          extractStreetAddress(text, cityHint)
   ├─ lib/jobstore.js         addJobs(paths, board, cards, extra)
   └─ lib/postingtext.js      save(paths, jobs, jobId, description, 'feed')

scripts/check_commute.js
   └─ lib/commute.js  destinationFor(job, boardKind, cfg)   street | zip-centroid | city-centroid | strict-rejection
                       judgeDestination(cfg, measured, workplace, precision, routeFn)

scripts/pw.js            Boards.getBrowser(id)  — the only change to pw.js
scripts/jobs.js          commuteBadge: (city!) / no street address / stats.noStreetAddress
scripts/resolve_addresses.js  — unchanged default-scope logic, plus: skips every Feed_Job (jobUrl is
                                  empty, even with --all); includes a Strict_Rejection job by default

jobs.json records for Feed_Jobs are otherwise consumed exactly like jobs from any other board,
because they are ordinary records with board = 'greenhouse' | 'lever' | 'ashby'.
```

`fetch_feeds.js` never touches Chrome, CDP, or `playwright`. It is a plain Node script using the built-in `fetch`. `scripts/boards/_template.js` continues to document only the browser kind; a new `scripts/boards/_template-feed.js` (added by this feature, following Requirement 1.8's "file per Feed_Board" and the steering doc) documents the feed kind for future boards, per the `adding-a-job-board` steering doc (Requirement 12.4).

## Components and Interfaces

### `scripts/lib/boards.js` — `kind` support

```js
const REQUIRED_BROWSER = ['id', 'name', 'hosts', 'accountUrl', 'jobUrl', 'extractCards'];
const REQUIRED_FEED = ['id', 'name', 'hosts', 'fetch'];
const FEED_DEFAULTS = {
  accountUrl: null, searchUrl: null, searchFormUrl: null, extractCards: null,
  jobUrl: () => '',
  // every other DEFAULTS entry (blockedText, pageDelayMs, afterApply, ...) stays as-is;
  // a feed board simply never reaches the code paths that read them.
};

function load() {
  if (cache) return cache;
  cache = new Map();
  for (const file of fs.readdirSync(DIR).filter(f => f.endsWith('.js') && !f.startsWith('_')).sort()) {
    const mod = require(path.join(DIR, file));
    const kind = mod.kind || 'browser';
    const required = kind === 'feed' ? REQUIRED_FEED : REQUIRED_BROWSER;
    const missing = required.filter(k => mod[k] === undefined);
    if (missing.length) throw new Error(`scripts/boards/${file} is missing: ${missing.join(', ')}`);
    if (`${mod.id}.js` !== file) throw new Error(`scripts/boards/${file}: id "${mod.id}" must match the file name`);
    if (!/^[a-z0-9-]+$/.test(mod.id)) throw new Error(`scripts/boards/${file}: id must be lowercase letters, digits, hyphens`);
    if (kind === 'browser' && !mod.searchUrl && !mod.searchFormUrl) throw new Error(`scripts/boards/${file} needs searchUrl or searchFormUrl`);
    cache.set(mod.id, kind === 'feed' ? { ...FEED_DEFAULTS, ...DEFAULTS, ...mod } : { ...DEFAULTS, ...mod });
  }
  return cache;
}

const feedBoards = () => list().filter(b => b.kind === 'feed');
const browserBoards = () => list().filter(b => (b.kind || 'browser') === 'browser');

function enabledIds(profile) {
  const want = profile && profile.search && profile.search.boards;
  const browserIds = browserBoards().map(b => b.id);
  return (Array.isArray(want) && want.length ? want : browserIds).filter(id => browserIds.includes(id));
}

/** Like get(id), but throws a feed-specific message instead of returning a Feed_Board (Requirement 1.15). */
function getBrowser(id) {
  const b = get(id);
  if (b.kind === 'feed') throw new Error(`${id} is a feed board; it is fetched with scripts/fetch_feeds.js, not the browser`);
  return b;
}
```

`enabledIds` now intersects with `browserBoards()` ids (Requirement 1.6) rather than returning `ids()` wholesale, so a Feed_Board id in `profile.search.boards` is silently dropped from the browser-search flow — `applicant.js show` separately reports it as a problem (Requirement 3.12), computed from the *raw* `profile.search.boards` list rather than from `enabledIds`'s filtered result (Requirement 14.4), so the applicant finds out. `forUrl`, `list`, `ids`, `get` are otherwise unchanged; Feed_Boards' `hosts` (e.g. Greenhouse's `boards.greenhouse.io`, Lever's `jobs.lever.co`, Ashby's `jobs.ashbyhq.com`) let `forUrl` recognize a feed-origin job page URL exactly as it does for a browser board.

#### Injectable loader (Requirement 1.16)

`load()` is refactored to accept its source instead of always reading `DIR` from disk, so a test builds a registry from in-memory modules without touching `scripts/boards/`:

```js
function buildRegistry(entries /* [{ file, mod }] */) {
  const map = new Map();
  for (const { file, mod } of entries) {
    const kind = mod.kind || 'browser';
    const required = kind === 'feed' ? REQUIRED_FEED : REQUIRED_BROWSER;
    const missing = required.filter(k => mod[k] === undefined);
    if (missing.length) throw new Error(`scripts/boards/${file} is missing: ${missing.join(', ')}`);
    if (`${mod.id}.js` !== file) throw new Error(`scripts/boards/${file}: id "${mod.id}" must match the file name`);
    if (!/^[a-z0-9-]+$/.test(mod.id)) throw new Error(`scripts/boards/${file}: id must be lowercase letters, digits, hyphens`);
    if (kind === 'browser' && !mod.searchUrl && !mod.searchFormUrl) throw new Error(`scripts/boards/${file} needs searchUrl or searchFormUrl`);
    map.set(mod.id, kind === 'feed' ? { ...FEED_DEFAULTS, ...DEFAULTS, ...mod } : { ...DEFAULTS, ...mod });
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
```

`buildRegistry` is exported alongside `load`, so a test calls `buildRegistry([{ file: 'greenhouse.js', mod: { id: 'greenhouse', ... } }])` directly — this is "a module-validation function together with a list of in-memory modules" per Requirement 1.16; the production path (`load()`) still reads the real directory. New exports from `scripts/lib/boards.js`: `getBrowser`, `feedBoards`, `browserBoards`, `buildRegistry`.

### Feed_Card and Feed_Error shapes (shared by all three boards)

```js
/** @typedef {{
 *   nativeId: string, title: string, company: string, location: string,
 *   salary: string, url: string, description: string,
 *   workplace?: 'remote'|'hybrid'|'onsite', workplaceHint?: 'remote',
 *   ats: { type: 'Greenhouse'|'Lever'|'Ashby', url: string, reqId?: string },
 * }} FeedCard */

/** @typedef {{ code: 'not-found'|'rate-limited'|'http-error'|'network'|'timeout'|'invalid-response',
 *   type: string, slug: string, company: string, status?: number, retryAfter?: string, message: string }} FeedError */

function feedError(code, { type, slug, company, status, retryAfter, message }) {
  const e = new Error(message);
  Object.assign(e, { code, type, slug, company, ...(status != null ? { status } : {}), ...(retryAfter ? { retryAfter } : {}) });
  return e;
}
```

A `FeedError` is a plain `Error` with extra fields, thrown (rejected) from `fetch(query)`; `fetch_feeds.js` reads `e.code`/`e.type`/`e.slug`/`e.company` to build its summary. It never includes request headers or `.env` values (Requirement 10.11) because the error object only ever carries the fields above.

Shared HTML-to-plain-text helper, used by all three boards (kept in each board file, not a new shared module, to keep each Feed_Board self-contained per the one-module-per-ATS Glossary definition — but implemented identically):

```js
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
function decodeEntities(s) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
function htmlToPlainText(html) {
  if (!html) return '';
  const withBreaks = html.replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6])\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
  return decodeEntities(withBreaks).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').replace(/[ \t]*\n[ \t]*/g, '\n').trim();
}
```

This satisfies Requirement 1.10 for all three ATSes without a new dependency (no HTML parser library). Greenhouse's `content` is HTML-escaped HTML (the raw string is HTML with entities, straightforwardly handled by `decodeEntities` + tag stripping); Lever's `descriptionPlain`/`lists`/`additionalPlain` are already plain text/lightly-tagged HTML list fragments, so only tag-stripping and whitespace cleanup apply (there is little left to decode, but running it through the same helper is harmless and keeps one code path); Ashby's `descriptionPlain` is already plain text, so `htmlToPlainText` is effectively a no-op whitespace normalizer for it.

An injectable HTTP function keeps every board testable without the network (Requirement 11.2–11.3):

```js
async function httpGetJson(url, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    throw e.name === 'AbortError' ? Object.assign(new Error('timeout'), { _kind: 'timeout' }) : Object.assign(new Error(e.message), { _kind: 'network' });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404) throw Object.assign(new Error('not found'), { _kind: 'not-found' });
  if (res.status === 429) throw Object.assign(new Error('rate limited'), { _kind: 'rate-limited', retryAfter: res.headers.get('retry-after') || undefined });
  if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { _kind: 'http-error', status: res.status });
  try { return await res.json(); } catch { throw Object.assign(new Error('invalid json'), { _kind: 'invalid-response' }); }
}
```

Each board's `fetch(query)` calls `httpGetJson`, catches the `_kind`-tagged error, and re-throws a `feedError(e._kind, { type, slug: query.slug, company: query.company, status: e.status, retryAfter: e.retryAfter, message: ... })`. `query` carries `slug`, `company`, `timeoutMs` and an optional `fetchImpl` (Requirements 1.18, 11.2); each board passes `query.timeoutMs` straight through to `httpGetJson`'s `timeoutMs` option, so the 20-second default lives in the caller (`fetch_feeds.js`, Requirement 2.15), not in the board or in `httpGetJson` itself. `fetchImpl` lets tests inject a stub without touching `globalThis.fetch`; `fetch_feeds.js` never sets `fetchImpl`, so production always uses the real `fetch`.

Each board also wraps its own response-mapping step (the `.map(raw => ...)` call) in a `try`/`catch`: if building a Feed_Card from a raw entry throws anything that is not already a Feed_Error (a vendor response with a shape the mapper didn't expect), the board rejects with `feedError('invalid-response', { type, slug, company, message: ... })` instead of letting the original error (e.g. a `TypeError` from reading a property of `undefined`) escape `fetch()` unlabeled (Requirement 1.19).

### `scripts/boards/greenhouse.js`

```js
module.exports = {
  id: 'greenhouse', name: 'Greenhouse', hosts: ['boards-api.greenhouse.io', 'boards.greenhouse.io', 'job-boards.greenhouse.io'],
  kind: 'feed',
  async fetch({ slug, company, fetchImpl }) {
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
    let data;
    try { data = await httpGetJson(url, { fetchImpl }); }
    catch (e) { throw feedError(e._kind, { type: 'greenhouse', slug, company, status: e.status, retryAfter: e.retryAfter, message: `Greenhouse board "${slug}": ${e.message}` }); }
    const jobs = Array.isArray(data.jobs) ? data.jobs : null;
    if (!jobs) throw feedError('invalid-response', { type: 'greenhouse', slug, company, message: `Greenhouse board "${slug}": response has no "jobs" array` });
    return jobs.map(raw => {
      const location = (raw.location && raw.location.name) || '';
      const card = {
        nativeId: String(raw.id), title: raw.title || '', company, location, salary: '',
        url: raw.absolute_url || '', description: htmlToPlainText(raw.content || ''),
        ats: { type: 'Greenhouse', url: raw.absolute_url || '' },
      };
      applyWorkplace(card, location);  // Greenhouse's Job Board API gives no structured remote/workplace field
      return card;
    });
  },
};
```

Notes specific to Greenhouse (see the endpoint-differences note below): there is no structured workplace field in the public Job Board API response, so every Greenhouse card relies on `workplaceHint` from location text only (Requirement 1.14); `ats.reqId` is omitted because the public feed does not expose a requisition id separate from `id`/`absolute_url`; `content` is HTML-escaped HTML and must be unescaped before tag-stripping, which `htmlToPlainText` does in one pass.

### `scripts/boards/lever.js`

```js
module.exports = {
  id: 'lever', name: 'Lever', hosts: ['api.lever.co', 'jobs.lever.co'],
  kind: 'feed',
  async fetch({ slug, company, fetchImpl }) {
    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
    let data;
    try { data = await httpGetJson(url, { fetchImpl }); }
    catch (e) { throw feedError(e._kind, { type: 'lever', slug, company, status: e.status, retryAfter: e.retryAfter, message: `Lever site "${slug}": ${e.message}` }); }
    if (!Array.isArray(data)) throw feedError('invalid-response', { type: 'lever', slug, company, message: `Lever site "${slug}": response is not an array of postings` });
    return data.map(raw => {
      const cats = raw.categories || {};
      const location = cats.location || '';
      const lists = (raw.lists || []).map(l => `${l.text || ''}\n${htmlToPlainText(l.content || '')}`).join('\n\n');
      const description = [raw.descriptionPlain, lists, raw.additionalPlain].filter(Boolean).join('\n\n');
      const card = {
        nativeId: String(raw.id), title: raw.text || '', company, location, salary: '',
        url: raw.hostedUrl || '', description,
        ats: { type: 'Lever', url: raw.applyUrl || raw.hostedUrl || '' },
      };
      mapLeverWorkplace(card, raw.workplaceType, location);
      return card;
    });
  },
};

function mapLeverWorkplace(card, workplaceType, location) {
  const map = { 'on-site': 'onsite', remote: 'remote', hybrid: 'hybrid' };
  if (workplaceType && map[workplaceType]) card.workplace = map[workplaceType];
  else applyWorkplace(card, location); // 'unspecified' or missing: fall back to location-text hinting
}
```

Notes specific to Lever: `descriptionPlain` is already plain text, so `description` is built by joining `descriptionPlain`, the flattened `lists` (each entry's `content` is lightly-tagged HTML, so each is run through `htmlToPlainText`), and `additionalPlain` — matching the shape the sibling `find-a-job-ai` project already treats as "the full body" (its `lists` concatenation). `url` uses `hostedUrl` for the public posting page per Requirement 1.11; `ats.url` prefers `applyUrl` (Lever's direct application-form URL) and falls back to `hostedUrl` when `applyUrl` is absent. `workplaceType` is structured (`on-site`/`remote`/`hybrid`/`unspecified`) so it is mapped directly to `workplace` per Requirement 1.13 — this is a difference from Greenhouse's feed, which has no equivalent field, and is called out below. `ats.reqId` is omitted: Lever's public API exposes no separate requisition identifier distinct from its posting `id`.

### `scripts/boards/ashby.js`

```js
module.exports = {
  id: 'ashby', name: 'Ashby', hosts: ['api.ashbyhq.com', 'jobs.ashbyhq.com'],
  kind: 'feed',
  async fetch({ slug, company, fetchImpl }) {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`;
    let data;
    try { data = await httpGetJson(url, { fetchImpl }); }
    catch (e) { throw feedError(e._kind, { type: 'ashby', slug, company, status: e.status, retryAfter: e.retryAfter, message: `Ashby board "${slug}": ${e.message}` }); }
    const jobs = Array.isArray(data.jobs) ? data.jobs : null;
    if (!jobs) throw feedError('invalid-response', { type: 'ashby', slug, company, message: `Ashby board "${slug}": response has no "jobs" array` });
    return jobs.map(raw => {
      const location = raw.location || '';
      const card = {
        nativeId: String(raw.id), title: raw.title || '', company, location, salary: '',
        url: raw.jobUrl || '', description: htmlToPlainText(raw.descriptionPlain || raw.descriptionHtml || ''),
        ats: { type: 'Ashby', url: raw.applyUrl || raw.jobUrl || '' },
      };
      mapAshbyWorkplace(card, raw.workplaceType, location);
      return card;
    });
  },
};

function mapAshbyWorkplace(card, workplaceType, location) {
  const map = { OnSite: 'onsite', Remote: 'remote', Hybrid: 'hybrid' };
  if (workplaceType && map[workplaceType]) card.workplace = map[workplaceType];
  else applyWorkplace(card, location);
}
```

Notes specific to Ashby: `descriptionPlain` is already plain text (an HTML-free rendering Ashby provides alongside `descriptionHtml`), so `htmlToPlainText` only normalizes whitespace in the common case; the board falls back to stripping `descriptionHtml` if `descriptionPlain` is ever absent. `location` is the single primary-location string Ashby returns (`job.location`); `secondaryLocations[]` and the structured `address`/`postalAddress` object are not read by this feature — multi-location postings and precise city/region/country breakdown are out of scope, and `location` alone drives Requirement 1.14's location-text hinting when `workplaceType` is `OnSite`/not helpful. `workplaceType` is Ashby's own enum (`OnSite`|`Remote`|`Hybrid`), distinct in spelling from Lever's (`on-site` lowercase-hyphenated), so each board keeps its own map rather than sharing one. Ashby additionally exposes `isRemote` (true for both `Remote` and `Hybrid`), which is redundant with `workplaceType` and is not read, matching Requirement 1.13's instruction to map to exactly `remote`/`hybrid`/`onsite`. `ats.reqId` is omitted: Ashby's public posting API exposes no separate requisition identifier.

### Shared `applyWorkplace` (location-text hinting, Requirement 1.14)

```js
function applyWorkplace(card, location) {
  if (/\bremote\b/i.test(location || '')) card.workplaceHint = 'remote';
}
```

### `scripts/lib/applicant.js` additions

```js
const EMPLOYER_TYPES = ['greenhouse', 'lever', 'ashby'];
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const EMPLOYER_KEYS = new Set(['type', 'slug', 'company', 'location', 'allInMarket', 'ref']);

/** scripts/lib/data/employer-catalogue.json, or [] if the file does not exist. */
function loadEmployerCatalogue() {
  const file = path.join(__dirname, 'data', 'employer-catalogue.json');
  if (!fs.existsSync(file)) return [];
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error(`${file} is not valid JSON`); }
  if (!Array.isArray(data)) throw new Error(`${file} must be a JSON array`);
  const problems = [];
  const seen = new Map();
  data.forEach((entry, i) => {
    const missing = ['name', 'type', 'slug', 'company'].filter(k => !entry || !entry[k]);
    if (missing.length) { problems.push(`employer-catalogue.json[${i}] is missing: ${missing.join(', ')}`); return; }
    const key = String(entry.name).toLowerCase();
    if (seen.has(key)) problems.push(`employer-catalogue.json[${i}] duplicates name "${entry.name}" (also at [${seen.get(key)}])`);
    seen.set(key, i);
  });
  if (problems.length) throw new Error(problems.join('; '));
  return data;
}

/** Always returns an array of problem strings; never throws. */
function validateEmployers(profile, catalogue = []) {
  const problems = [];
  const employers = profile && profile.search && profile.search.employers;
  if (employers === undefined) return problems;
  if (!Array.isArray(employers)) return [`search.employers must be an array`];
  const byNameLower = new Map(catalogue.map(c => [String(c.name).toLowerCase(), c]));
  const seenTypeSlug = new Set();
  employers.forEach((e, i) => {
    const where = `search.employers[${i}]`;
    if (!e || typeof e !== 'object') { problems.push(`${where} must be an object`); return; }
    const extraKeys = Object.keys(e).filter(k => !EMPLOYER_KEYS.has(k));
    if (extraKeys.length) problems.push(`${where} has unknown key(s): ${extraKeys.join(', ')}`);
    if (e.ref !== undefined) {
      if (!byNameLower.has(String(e.ref).toLowerCase())) {
        problems.push(`${where}.ref "${e.ref}" is not in the employer catalogue. Known: ${[...byNameLower.keys()].join(', ') || '(none)'}`);
      }
      if (e.location !== undefined && (typeof e.location !== 'string' || !e.location.trim())) problems.push(`${where}.location must be a non-empty string`);
      if (e.allInMarket !== undefined && typeof e.allInMarket !== 'boolean') problems.push(`${where}.allInMarket must be a boolean`);
      return; // a Catalogue_Reference is not checked against type/slug/company rules below
    }
    if (!EMPLOYER_TYPES.includes(e.type)) problems.push(`${where}.type must be one of: ${EMPLOYER_TYPES.join(', ')}`);
    if (typeof e.slug !== 'string' || !SLUG_RE.test(e.slug)) problems.push(`${where}.slug must match ${SLUG_RE}`);
    if (!e.company || typeof e.company !== 'string') problems.push(`${where}.company must be a non-empty string`);
    if (e.location !== undefined && (typeof e.location !== 'string' || !e.location.trim())) problems.push(`${where}.location must be a non-empty string`);
    if (e.allInMarket !== undefined && typeof e.allInMarket !== 'boolean') problems.push(`${where}.allInMarket must be a boolean`);
    if (e.type && e.slug) {
      const key = `${e.type}:${e.slug}`.toLowerCase();
      if (seenTypeSlug.has(key)) problems.push(`${where} duplicates type+slug "${e.type}:${e.slug}" already listed`);
      seenTypeSlug.add(key);
    }
  });
  return problems;
}

/** Always returns an array of problem strings; never throws (Requirement 13.1). */
function validateCommute(profile) {
  const problems = [];
  const v = profile && profile.commute && profile.commute.requireStreetAddress;
  if (v !== undefined && typeof v !== 'boolean') problems.push(`commute.requireStreetAddress must be a boolean (got ${JSON.stringify(v)})`);
  return problems;
}

module.exports = { /* ...existing exports..., */ EMPLOYER_TYPES, loadEmployerCatalogue, validateEmployers, validateCommute };
```

`applicant.js show` calls `validateEmployers(profile, A.loadEmployerCatalogue())` (wrapping the catalogue load in try/catch so a broken catalogue file becomes one problem string, not a crash of `show`) and appends the results to `problems`, plus the separate `search.boards` feed-id check (Requirement 3.12):

```js
const feedIdsInSearchBoards = (profile.search && profile.search.boards || []).filter(id => Boards.feedBoards().some(b => b.id === id));
if (feedIdsInSearchBoards.length) problems.push(`search.boards lists feed board(s) (${feedIdsInSearchBoards.join(', ')}); feed boards are driven by search.employers, remove them from search.boards`);
```

`show` also calls `A.validateCommute(profile)` and appends its problems (Requirement 13.2). The unknown-board check changes from testing `Boards.enabledIds(profile)` (the already-filtered browser-id list) to testing the **raw** `profile.search.boards` array against the union of `Boards.ids()` and the Feed_Board ids, so that an id that is neither a known browser board nor a known feed board is still reported, while a feed id (now legitimately absent from `enabledIds`) is not double-reported as "unknown" — it is reported separately by the `feedIdsInSearchBoards` check above (Requirement 14.4):

```js
const rawBoards = (profile.search && profile.search.boards) || [];
const knownIds = new Set([...Boards.ids(), ...Boards.feedBoards().map(b => b.id)]);
const unknownBoards = rawBoards.filter(id => !knownIds.has(id));
if (unknownBoards.length) {
  problems.push(`search.boards has unknown board(s): ${unknownBoards.join(', ')}. Available: ${Boards.browserBoards().map(b => b.id).join(', ')}` +
    (Boards.feedBoards().length ? ` (feed boards, configured under search.employers instead: ${Boards.feedBoards().map(b => b.id).join(', ')})` : ''));
}
```

`show`'s output splits `boards.available` (browser boards only, as before) from a new `boards.feed` array (Requirement 14.5):

```js
boards: { enabled, available: Boards.browserBoards().map(b => `${b.id} (${b.name})`), feed: Boards.feedBoards().map(b => `${b.id} (${b.name})`) },
```

When every registered board happens to be a Feed_Board (an edge case worth a unit test, not a property: an applicant's local registry has no browser boards installed), `available` is `[]` and the unknown-board message above still lists the feed ids in its parenthetical, so the applicant is told where to look instead of seeing an empty "Available:" list.

### `scripts/fetch_feeds.js`

`getContext()` runs only under `require.main === module` (Requirement 2.14), and the per-run body is the exported `runFeeds(ctx, { fetchImpl, catalogue, ... })`, so a test calls it with a hand-built `ctx` and a stub `fetchImpl`, with no applicant profile on disk and no network access:

```js
#!/usr/bin/env node
const { getContext } = require('./lib/context');
const Boards = require('./lib/boards');
const S = require('./lib/jobstore');
const PostingText = require('./lib/postingtext');
const A = require('./lib/applicant');
const { extractStreetAddress } = require('./lib/address');

const out = obj => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
const FETCH_TIMEOUT_MS = 20000;

function resolveEmployer(entry, catalogue) {
  if (entry.ref === undefined) return entry;
  const base = catalogue.find(c => String(c.name).toLowerCase() === String(entry.ref).toLowerCase());
  return { type: base.type, slug: base.slug, company: base.company, location: entry.location ?? base.location, allInMarket: entry.allInMarket ?? base.allInMarket };
}

function titleMatches(cardTitle, titles) {
  const words = s => String(s || '').toLowerCase().match(/\S+/g) || [];
  const cardWords = new Set(words(cardTitle));
  return (titles || []).some(t => words(t).every(w => cardWords.has(w)));
}

function workplaceOfCard(card) { return card.workplace || card.workplaceHint || null; }

function cityOf(loc) { return String(loc || '').split(',')[0].trim(); }

function locationMatches(card, employer, locations) {
  if (employer.allInMarket) return true;
  const text = (card.location || '').toLowerCase();
  const words = s => String(s || '').toLowerCase().match(/\S+/g) || [];
  return (locations || []).some(loc => {
    const city = cityOf(loc);
    if (!city) return false;
    const cityWords = words(city);
    return cityWords.length && cityWords.every(w => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
  });
}

function marketMatch(card, employer, search) {
  if (!titleMatches(card.title, search.titles)) return false;
  const accepted = search.workplace && search.workplace.length ? search.workplace : ['remote', 'hybrid', 'onsite'];
  const wp = workplaceOfCard(card);
  if (wp && !accepted.includes(wp)) return false;
  if (wp === 'remote' && accepted.includes('remote')) return true;
  return locationMatches(card, employer, search.locations);
}

/**
 * Performs one full fetch run for ctx. opts.fetchImpl is passed to every board's fetch();
 * opts.catalogue, when given, replaces A.loadEmployerCatalogue() (tests pass an in-memory array).
 * Never calls getContext(). Returns the same object `out()` prints. (Requirement 2.14)
 */
async function runFeeds(ctx, { fetchImpl, catalogue: catalogueOverride } = {}) {
  const search = ctx.profile.search || {};
  const employersRaw = search.employers;
  if (!Array.isArray(employersRaw) || !employersRaw.length) {
    return { ok: false, error: 'profile.search.employers is empty. Add at least one employer to search (see applicants/_template/profile.js).' };
  }
  if (!search.titles || !search.titles.length) {
    return { ok: false, error: 'profile.search.titles is empty. Add at least one title before fetching feeds.' };
  }

  let catalogue;
  if (catalogueOverride !== undefined) catalogue = catalogueOverride;
  else { try { catalogue = A.loadEmployerCatalogue(); } catch (e) { return { ok: false, error: e.message }; } }

  const problems = A.validateEmployers(ctx.profile, catalogue);
  // Re-derive which entries are individually invalid, so only those are skipped (Requirement 3.14).
  const perEntryProblems = employersRaw.map((e, i) => A.validateEmployers({ search: { employers: [e] } }, catalogue));
  // Duplicate type+slug (Requirement 3.7) is validated once here, not inside validateEmployers'
  // per-entry loop, so the message can cite both entries' indexes.
  const seenTypeSlug = new Map(); // "type:slug" -> first index
  employersRaw.forEach((e, i) => {
    if (perEntryProblems[i].length || !e.type || !e.slug) return;
    const key = `${e.type}:${e.slug}`.toLowerCase();
    if (seenTypeSlug.has(key)) problems.push(`search.employers[${i}] duplicates type+slug "${e.type}:${e.slug}" already listed at search.employers[${seenTypeSlug.get(key)}]`);
    else seenTypeSlug.set(key, i);
  });
  problems.forEach(p => console.error(p));

  const rateLimited = new Set(); // Feed_Board ids no longer called this run
  const results = [];
  let hadError = false;

  for (let i = 0; i < employersRaw.length; i++) {
    const raw = employersRaw[i];
    if (perEntryProblems[i].length) { results.push({ entry: raw, skipped: 'invalid', problems: perEntryProblems[i] }); continue; }
    const employer = resolveEmployer(raw, catalogue);
    if (rateLimited.has(employer.type)) { results.push({ type: employer.type, slug: employer.slug, company: employer.company, status: 'skipped-after-rate-limit' }); continue; }

    const board = Boards.get(employer.type);
    let cards;
    try {
      cards = await board.fetch({ slug: employer.slug, company: employer.company, timeoutMs: FETCH_TIMEOUT_MS, fetchImpl });
    } catch (e) {
      hadError = true;
      if (e.code === 'rate-limited') rateLimited.add(employer.type);
      results.push({ type: employer.type, slug: employer.slug, company: employer.company, error: { code: e.code, message: e.message, status: e.status, retryAfter: e.retryAfter } });
      continue;
    }

    if (employer.location) for (const c of cards) c.location = employer.location;
    const fetched = cards.length;
    const warnings = [];
    // "kind" (not "type") distinguishes this from employer.type, which the earlier design conflated
    // as the key `type` on the same object (Requirement 10.8). empty-feed is a warning, never a Feed_Error.
    if (fetched === 0) warnings.push({ kind: 'empty-feed', type: employer.type, slug: employer.slug, message: `${employer.type} board "${employer.slug}" returned zero postings; the employer may have no openings, or the slug may be wrong.` });

    const matched = cards.filter(c => marketMatch(c, employer, search));
    const forStore = matched.map(({ description, ...rest }) => rest); // Requirement 2.7: never store description
    const { added } = S.addJobs(ctx.paths, board, forStore, { foundVia: `feed:${employer.type}:${employer.slug}` });

    // Street-address-in-description + posting text, for newly added jobs only.
    const jobs = S.loadJobs(ctx.paths);
    const noDescription = [];
    const possibleDuplicates = [];
    for (const rec of added) {
      const match = matched.find(c => c.nativeId === rec.nativeId);
      const description = match ? match.description : '';
      const cityHint = cityOf(rec.location);
      const addr = description ? extractStreetAddress(description, cityHint) : null;
      for (const j of jobs) {
        if (j.jobId !== rec.jobId) continue;
        if (addr) { j.resolvedAddress = addr; j.addressResolved = true; j.addressSource = 'feed-description'; }
        else j.addressResolved = false;
      }
      if (rec.possibleDuplicateOf) possibleDuplicates.push({ jobId: rec.jobId, possibleDuplicateOf: rec.possibleDuplicateOf, title: rec.title, company: rec.company, location: rec.location });
      if (!description) { noDescription.push(rec.jobId); continue; }
      try { PostingText.save(ctx.paths, jobs, rec.jobId, description, 'feed'); }
      catch (e) { results.push({ type: employer.type, slug: employer.slug, jobId: rec.jobId, postingTextError: e.message }); }
    }
    S.saveJobs(ctx.paths, jobs);

    results.push({
      type: employer.type, slug: employer.slug, company: employer.company,
      counts: { fetched, matched: matched.length, added: added.length, alreadyTracked: matched.length - added.length },
      ...(warnings.length ? { warnings } : {}),
      ...(noDescription.length ? { noDescription } : {}),
      ...(possibleDuplicates.length ? { possibleDuplicates } : {}),
    });
  }

  const totals = results.reduce((t, r) => {
    if (!r.counts) return t;
    t.fetched += r.counts.fetched; t.matched += r.counts.matched; t.added += r.counts.added; t.alreadyTracked += r.counts.alreadyTracked;
    return t;
  }, { fetched: 0, matched: 0, added: 0, alreadyTracked: 0 });

  return { ok: !hadError, applicant: ctx.id, employers: results, totals, next: 'node scripts/screen_jobs.js' };
}

if (require.main === module) {
  const ctx = getContext();
  runFeeds(ctx).then(summary => { out(summary); process.exit(summary.ok ? 0 : 1); })
    .catch(e => { out({ ok: false, error: `FATAL: ${e.message}` }); process.exit(1); });
}

module.exports = { runFeeds, marketMatch, titleMatches, locationMatches, resolveEmployer };
```

Processing is strictly sequential (`for` with `await`, no `Promise.all`), satisfying Requirement 2.5 (employer order) and Requirement 10.1 (at most one request per employer, no concurrency that could look like a burst). The `rateLimited` set, checked before every `board.fetch` call, satisfies Requirement 10.4: once a type rate-limits, every remaining employer of that type is reported `skipped-after-rate-limit` without another request.

## Data Models

### `profile.search.employers` entries

```js
// scripts/lib/applicant.js EMPLOYER_TYPES = ['greenhouse', 'lever', 'ashby']
{ type: 'greenhouse', slug: 'acme', company: 'Acme Corp', location: 'Baltimore, MD', allInMarket: false }
// or, referencing the shared catalogue:
{ ref: 'Acme Corp', location: 'Remote - USA' } // location/allInMarket here override the catalogue entry
```

### `scripts/lib/data/employer-catalogue.json`

```json
[
  { "name": "Acme Corp", "type": "greenhouse", "slug": "acme", "company": "Acme Corp", "allInMarket": false, "verifiedDate": "2025-01-15" }
]
```

### Feed_Job record (new fields on an ordinary `jobs.json` record)

```js
{
  jobId: 'greenhouse:184726', board: 'greenhouse', nativeId: '184726',
  title: '...', company: '...', location: '...', salary: '',
  url: 'https://boards.greenhouse.io/acme/jobs/184726',
  workplace: 'hybrid',            // when the feed gave a structured value
  workplaceHint: 'remote',        // when only location text suggested it
  ats: { type: 'Greenhouse', url: 'https://boards.greenhouse.io/acme/jobs/184726' },
  resolvedAddress: '123 Main St, Baltimore, MD 21201', addressResolved: true, addressSource: 'feed-description',
  // or, when no street address was found in the description:
  // addressResolved: false,
  status: 'new', foundDate: '2025-01-20', foundVia: 'feed:greenhouse:acme',
  dupKey: '...', possibleDuplicateOf: 'indeed:adc...', // when jobstore.addJobs found a twin
}
```

No `description` field is ever present (Requirement 2.7, verified by Property 11 below); the full text lives only in `applicants/<id>/jobs/text/<safeJobId>.txt` via `Posting_Text_Store`.

### `lib/commute.js` — `destinationFor` and the Strict_Mode/city-centroid judge helper (Requirements 6, 13)

The destination choice is extracted into a pure function in `scripts/lib/commute.js`, taking the board's `kind` (`'feed'` or `'browser'`) and the commute config, so it is testable without `check_commute.js`'s module-level `getContext()`/`fetch` side effects, and so the feed/non-feed branch is explicit instead of implicit in field presence:

```js
/** Pure: no network, no module-level state. boardKind is 'feed' or 'browser' ('browser' for any board without kind: 'feed'). */
function destinationFor(job, boardKind, cfg) {
  if (job.resolvedAddress) return { destination: job.resolvedAddress, precision: 'street', hasStreetAddress: true };
  if (job.address) return { destination: `${job.address}, ${job.location || ''}`.replace(/,\s*$/, ''), precision: 'street', hasStreetAddress: true };
  // No street address. Strict_Mode (Requirement 13.5) short-circuits before any destination/precision
  // is chosen, for a job from ANY board, feed or not.
  if (cfg && cfg.requireStreetAddress === true) return { destination: null, precision: null, hasStreetAddress: false };
  // Off Strict_Mode: only a Feed_Job gets the city-centroid fallback (Requirement 6.3); every other
  // board keeps today's "<company>, <location>" zip-centroid destination (Requirement 6.8) — this is
  // the one branch point in the whole feature that is specific to the job's board kind.
  if (boardKind === 'feed') return { destination: job.location, precision: 'city-centroid', hasStreetAddress: false };
  return { destination: `${job.company}, ${job.location}`, precision: 'zip-centroid', hasStreetAddress: false };
}

/** Builds the commute record for a measured route plus a chosen destination/precision. Pure given `measured`. */
function judgeDestination(cfg, measured, workplace, precision) {
  const judged = judge(cfg, measured, workplace);
  if (precision === 'city-centroid' && judged.reachable === false) {
    // Requirement 6.5: a city-centroid estimate never hardens into "unreachable".
    return { ...judged, reachable: null, needsAddress: true,
      reason: `Provisional: ${measured.minutes != null ? `${measured.minutes} min estimate` : judged.reason} to city center only; supply a street address with check_commute.js --set-address` };
  }
  return judged; // city-centroid + reachable:true is returned as-is (Requirement 6.4); jobs.js adds the "(city!)" badge.
}
```

`destinationFor` and `judgeDestination` are exported from `scripts/lib/commute.js` alongside the existing `judge`/`rejudge`/`workplaceOf` (new exports: `destinationFor`, `judgeDestination`). `check_commute.js` becomes a thin caller:

```js
async function checkAndStore(jobs, job, cfg, routeFn) {
  const boardKind = (Boards.get(job.board).kind === 'feed') ? 'feed' : 'browser'; // Requirement 6.3's Feed_Job test
  const { destination, precision, hasStreetAddress } = C.destinationFor(job, boardKind, cfg);
  let result;
  if (!hasStreetAddress && cfg.requireStreetAddress === true) {
    // Requirement 13.5: zero Routes calls, a Strict_Rejection instead of a measured record.
    result = { mode: MODE, reachable: false, needsAddress: true, precision: null, destination: null,
      reason: `No street address on file; commute.requireStreetAddress requires one before this job can be checked`, checkedAt: new Date().toISOString() };
  } else {
    try {
      const measured = await routeFn(destination);
      result = { ...measured, ...C.judgeDestination(cfg, measured, C.workplaceOf(job), precision), precision, destination, checkedAt: new Date().toISOString() };
    } catch (e) {
      // Requirement 6.12: a thrown routing error for a Feed_Job without Has_Street_Address still becomes
      // a Provisional_Record (precision stays 'city-centroid'); for every other job it is the existing
      // bare reachable:null/error-message record.
      result = precision === 'city-centroid'
        ? { mode: MODE, reachable: null, needsAddress: true, reason: `Provisional: ${e.message}`, precision, destination, checkedAt: new Date().toISOString() }
        : { mode: MODE, reachable: null, reason: e.message, precision, destination, checkedAt: new Date().toISOString() };
    }
  }
  for (const j of jobs) if (j.jobId === job.jobId) j.commute = result;
  return result;
}
```

`checkAndStore` and every helper it calls (`route`, now exposed as the default `routeFn`) take `cfg` and `routeFn` as parameters instead of closing over module-level `cfg`/`fetch` (Requirement 13.16); `scripts/check_commute.js` calls `getContext()` and runs `main()` only under `require.main === module`, and the module-level `route(destination)` (the function that calls the global `fetch`) becomes the default value passed as `routeFn` in that guarded block — no other code path reaches the global `fetch`.

`check_commute.js --set-address <jobId> "<address>"` is unchanged in outcome: it still sets `resolvedAddress`/`addressResolved: true` and judges with `precision: 'street'`, which clears any prior Provisional_Record or Strict_Rejection and its `needsAddress` flag, for a Feed_Job exactly as for any other job (Requirements 6.6, 13.8). `isRemote(job)` (workplace `remote` or location starting with "Remote") continues to skip the job — including under Strict_Mode, so a remote job never gets a Strict_Rejection (Requirement 13.7) — before any of the above runs (Requirement 6.7). `jobs.js list --reachable` needs no change: a `needsAddress` job (Provisional_Record) and a Strict_Rejection both have `reachable !== true`, so the existing `reachable === true` filter already excludes both (Requirements 6.9, 13.14).

#### The `rejudge` guard (Requirement 6.10)

`jobs.js annotate --workplace` calls `commute.rejudge(cfg, commute, workplace)` when a job's workplace type is confirmed after the fact, with no new Routes call. Today `rejudge` returns the record unchanged only when `commute.minutes == null`; that is too narrow for a Provisional_Record or a `city-centroid` record, which can carry `minutes` returned under the previous, more lenient workplace limit. `rejudge` gains a precision-aware guard:

```js
function rejudge(cfg, commute, workplace) {
  if (!commute || commute.minutes == null) return commute;
  if (commute.precision === null) return commute; // Strict_Rejection: nothing to re-judge, no minutes were ever measured
  const wp = WORKPLACES.includes(workplace) ? workplace : null;
  const judged = judgeDestination(cfg, commute, wp, commute.precision);
  return { ...commute, ...judged };
}
```

Because `judgeDestination` already contains the "`city-centroid` + `reachable:false` → Provisional, never hard-`false`" rule, routing a re-judge through it automatically satisfies Requirement 6.10: re-judging a Provisional_Record or a `city-centroid` record never produces `reachable: false`, only `true` or a (possibly updated) Provisional_Record; a Strict_Rejection (`precision: null`) is returned unchanged because there is no measured `minutes` value to re-judge against a different workplace limit.

#### `jobs.js` badges (Requirements 6.11, 13.12)

```js
function commuteBadge(j) {
  const c = j.commute;
  if (!c) return 'commute:unchecked';
  if (c.reachable === false && c.needsAddress) return 'no street address'; // Strict_Rejection (Requirement 13.12)
  if (c.reachable === true) {
    const flag = c.precision === 'street' ? '' : c.precision === 'city-centroid' ? '(city!)' : '(zip!)'; // (city!) replaces the old blanket (zip!) for this precision (Requirement 6.11)
    return `${c.minutes}min${c.transfers ? `/${c.transfers}t` : ''}${flag}${c.basis && /not confirmed/.test(c.basis) ? '(?)' : ''}`;
  }
  if (c.reachable === false) return `X ${c.reason || 'unreachable'}`;
  return `? ${c.reason || 'error'}`; // Provisional_Record and any other error
}
```

`jobs.js stats` gains a `noStreetAddress` counter, counted separately from `unreachable` and `error` (Requirement 13.13):

```js
const c = { reachableStreet: 0, reachableCityOnly: 0, reachableZipOnly: 0, unreachable: 0, unchecked: 0, error: 0, noStreetAddress: 0 };
for (const j of uniq) {
  if (!j.commute) c.unchecked++;
  else if (j.commute.reachable === false && j.commute.needsAddress) c.noStreetAddress++;
  else if (j.commute.reachable === true) {
    j.commute.precision === 'street' ? c.reachableStreet++ : j.commute.precision === 'city-centroid' ? c.reachableCityOnly++ : c.reachableZipOnly++;
  }
  else if (j.commute.reachable === false) c.unreachable++;
  else c.error++;
}
```

### `scripts/resolve_addresses.js` — Strict_Rejection and Feed_Job handling (Requirements 13.9, 13.10)

The default scope gains one more inclusion rule and one more exclusion rule, so that running `check_commute.js` before or after `resolve_addresses.js` reaches the same jobs either way:

- **Include** a job whose `commute` is a Strict_Rejection (`reachable: false`, `needsAddress: true`, `precision: null`) when `addressResolved` is `undefined` — today's rule only re-includes a job whose `commute.reachable` is truthy, which a Strict_Rejection never is, so without this addition a Strict_Rejection job would never get a browser lookup (Requirement 13.10).
- **Exclude** every Feed_Job unconditionally, including under `--all`: a Feed_Job's `url`/`jobUrl` point at the ATS's public posting page, which `resolve_addresses.js` could technically open, but Requirement 1.4's `jobUrl: () => ''` on the Feed_Board object means the script's own "no `jobUrl` for this board" check already has nowhere to navigate — rather than silently producing an empty-navigation no-op per job, `resolve_addresses.js` filters Feed_Jobs out of its candidate list up front and reports them in its summary as `skippedFeedJobs: <count>`, with a one-line note that a Feed_Job's address comes only from its posting description during `fetch_feeds.js` (Requirement 1.10's description text) or from `check_commute.js --set-address`, never from a browser page.

```js
const skippedFeedJobs = candidates.filter(j => Boards.get(j.board).kind === 'feed');
const toResolve = candidates.filter(j => Boards.get(j.board).kind !== 'feed').filter(j => {
  if (!resolveAll && j.addressResolved !== undefined && !(j.commute && j.commute.precision === null)) return false;
  if (!resolveAll && !(j.commute?.reachable || !j.commute || j.commute.precision === null)) return false;
  return true;
});
```

With this ordering, running `fetch_feeds.js` → `check_commute.js` → `resolve_addresses.js` leaves every Feed_Job already excluded by the Feed_Job filter (no browser visit was ever appropriate for it), and running `resolve_addresses.js` → `check_commute.js` on a mixed browser-board run is unaffected because Requirement 13.10's added inclusion rule only ever widens the set, never narrows what `check_commute.js` itself does next.

## Error Handling

- Every Feed_Board error is a `FeedError`-shaped `Error` (`code`, `type`, `slug`, `company`, optional `status`/`retryAfter`), thrown from `fetch(query)` and never retried inside the board module or `fetch_feeds.js` (Requirement 10.1).
- `fetch_feeds.js` catches a `FeedError` per employer, records it in the run summary, and continues to the next employer (Requirement 10.9), except that a `rate-limited` error adds that `type` to a skip-set consulted before every later `fetch` call (Requirement 10.4).
- A thrown `FeedError` means `Job_Store.addJobs` is never called for that employer, so nothing is written for it (Requirement 10.10).
- `Posting_Text_Store.save` throwing for one job (empty description already filtered out; realistically this is an "unknown jobId" defensive case, since the jobId was just created) is caught per-job, reported with the `jobId`, and does not remove the already-added Feed_Job (Requirement 7.3).
- A description longer than `Posting_Text_Store`'s size cap is not an error: `save` stores it truncated and sets its own `truncated` metadata flag; `fetch_feeds.js` makes no length check of its own and does not treat a long description specially beyond passing it to `save` and leaving that flag in place (Requirement 7.2).
- A malformed or unreadable `employer-catalogue.json` is a hard stop before any HTTP request (Requirement 4.2) — `A.loadEmployerCatalogue()` throws, `fetch_feeds.js` prints the error and exits non-zero without entering the per-employer loop. `applicant.js show` instead catches it and folds it into `problems`, since `show` must not crash for an unrelated catalogue typo.
- `validateEmployers` never throws; invalid individual entries are skipped (logged, not fatal) while the remaining valid entries still run (Requirement 3.14), matching `screen_jobs.js`'s existing per-item tolerance pattern.
- `fetch_feeds.js` exits 0 only when every employer produced a result with no `error` key; any `error` sets a non-zero exit after the full employer list has been processed (Requirement 2.13). An `empty-feed` warning never sets `hadError` and never affects the exit code (Requirement 10.8) — it is pushed to a `warnings` array, not treated as an `error`.
- `check_commute.js`'s end-of-run summary reports the count of jobs excluded under Strict_Mode (Strict_Rejections produced this run) on its own line, separate from `reachable`/`unreachable`/`error`, mirroring `jobs.js stats`' `noStreetAddress` counter (Requirement 13.15).

## Endpoint differences (Greenhouse vs. Lever vs. Ashby)

Verified in March 2025 against the vendors' current public documentation and a third-party walkthrough that exercised all three endpoints directly ([Greenhouse Job Board API](https://app.greenhouse.io/configure/dev_center/api_documentation), [Lever Postings API](https://github.com/lever/postings-api/blob/master/README.md), [Ashby Job Postings API](https://developers.ashbyhq.com/docs/public-job-posting-api); cross-checked against [a hands-on comparison of the three endpoints](https://dev.to/fecklesspleb/reading-greenhouse-lever-and-ashby-job-boards-from-their-public-json-endpoints-1651)) and against the same three endpoints as read by the sibling `find-a-job-ai` project's `scrape_ats_board` (`~/dev/find-a-job-ai/scripts/daily_job_search.py`, lines ~1130–1162):

| | Greenhouse | Lever | Ashby |
|---|---|---|---|
| Endpoint | `GET boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true` | `GET api.lever.co/v0/postings/{slug}?mode=json` | `GET api.ashbyhq.com/posting-api/job-board/{slug}` |
| Top-level shape | `{ jobs: [...], meta: {...} }` | bare `[...]` array | `{ jobs: [...], apiVersion, compensation? }` |
| Title field | `title` | `text` | `title` |
| Location field | `location.name` (single string) | `categories.location` (single string; `categories.allLocations` lists more) | `location` (single string); `secondaryLocations[]` for more (not read by this feature) |
| Structured workplace field | **none** — Greenhouse's public Job Board API exposes no remote/workplace enum; every card falls back to `workplaceHint` from location text | `workplaceType`: `unspecified`\|`on-site`\|`remote`\|`hybrid` | `workplaceType`: `OnSite`\|`Remote`\|`Hybrid`, plus a redundant `isRemote` boolean (not read) |
| Description | `content` — **HTML, and the field itself is only present when the request includes `content=true`**; per community write-ups, the raw string is HTML-escaped HTML, so it must be unescaped before tags are stripped | `descriptionPlain` (already plain text) + `lists[]` (`{ text, content }`, `content` is HTML needing stripping) + `additionalPlain` (plain text) — this feature joins all three | `descriptionPlain` (already plain text); `descriptionHtml` also exists as a fallback source |
| Canonical posting URL | `absolute_url` | `hostedUrl` | `jobUrl` |
| Apply-form URL | same as posting URL (Greenhouse's public feed has no separate apply link) | `applyUrl` (falls back to `hostedUrl`) | `applyUrl` (falls back to `jobUrl`) |
| Requisition id | not exposed separately from `id`/`absolute_url` | not exposed separately from `id` | not exposed separately from `id` |
| Not-found behavior | HTTP 404 for an unknown board slug | HTTP 404 with `{ ok: false, error: "Document not found" }` body for an unknown site | HTTP 404 for an unknown board name |
| Salary | not in the base response (a separate `pay_transparency=true` parameter exists but this feature does not request it, so `salary` is always `''`) | optional `salaryRange` object (not read; `salary` is always `''`, consistent with keeping Feed_Cards' salary field simple until a future requirement asks for it) | optional, only with `includeCompensation=true` (not requested; `salary` is always `''`) |

This table is the basis for Requirement 1.13's "WHERE the feed gives a structured workplace value" clause: Greenhouse never has one, so its `workplace` field is always unset and `workplaceHint` is the only signal; Lever and Ashby both have one, with different enum spellings, each mapped in its own board module. It is also why `ats.reqId` (Requirement 1.12) is omitted for all three today — none of the three public feeds exposes a field distinct from the posting id that reads as a human-facing requisition number — Feed_Cards simply never set `reqId`, which is valid per Requirement 1.12's "only when the feed provides one."

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Board_Registry accepts a feed module without browser fields and fills safe defaults

For any board module with `kind: 'feed'` that defines `id`, `name`, `hosts` and `fetch`, loading the registry succeeds, and the resulting board object's `accountUrl`, `searchUrl` and `searchFormUrl` are `null` and calling its `jobUrl` with any string returns `''`.

**Validates: Requirements 1.1, 1.4**

### Property 2: Board_Registry rejects an incomplete module of either kind, naming the missing fields

For any board module missing one or more of its kind's required fields (`id`, `name`, `hosts`, `fetch` for `kind: 'feed'`; `id`, `name`, `hosts`, `accountUrl`, `jobUrl`, `extractCards`, and one of `searchUrl`/`searchFormUrl` for `kind: 'browser'` or no `kind`), loading the registry throws an error whose message contains the module's file name and every missing field name.

**Validates: Requirements 1.2, 1.3**

### Property 3: Boards partition by kind, `enabledIds` only returns browser ids, and `get`/`getBrowser`/`forUrl` behave per kind

For any set of registered board modules, every board in `list()` appears in exactly one of `feedBoards()`/`browserBoards()`, determined by whether its `kind` is `'feed'`, and every id in `enabledIds(profile)` — for any profile, including one with no `search.boards` — is the id of a board in `browserBoards()`. For any registered board id of either kind, `Boards.get(id)` returns an object whose `id` equals that id, and `Boards.getBrowser(id)` returns that same object when the board is a browser board and throws an error naming the id and `scripts/fetch_feeds.js` when it is a Feed_Board. For any Feed_Board and any URL whose hostname is (or is a subdomain of) one of that board's `hosts`, `Boards.forUrl(url)` returns that board.

**Validates: Requirements 1.5, 1.6, 1.7, 1.15**

### Property 4: Every Feed_Card's `nativeId` matches the source feed's job id, and `url`/`ats.url`/`ats.type` are populated per board

For any fixture feed response and any of the three Feed_Boards, every Feed_Card returned by `fetch` has a `nativeId` equal to the `String()` of that posting's id in the raw feed, a non-empty `url`, an `ats.url`, and `ats.type` equal to `'Greenhouse'`, `'Lever'`, or `'Ashby'` matching the board.

**Validates: Requirements 1.9, 1.11, 1.12**

### Property 5: Description conversion strips tags and decodes entities

For any raw description value containing HTML tags and HTML character entities, the Feed_Card's `description` produced from it contains none of the original tag markup and the entities are replaced by the characters they encode.

**Validates: Requirements 1.10**

### Property 6: Workplace mapping follows the structured-value-first rule

For any Feed_Card whose source feed gives a structured workplace/remote value, `card.workplace` is one of `remote`, `hybrid`, `onsite` and is derived from that value, never from location text. For any Feed_Card whose source feed gives no structured value (or Greenhouse, which never has one), `card.workplace` is unset, and `card.workplaceHint` is `'remote'` exactly when the location text contains the word "remote" (case-insensitive), and unset otherwise.

**Validates: Requirements 1.13, 1.14**

### Property 7: A request honors its `timeoutMs`, and a mapping failure always surfaces as `invalid-response`

For any `timeoutMs` value and a stubbed response that never resolves, a Feed_Board's `fetch` rejects at approximately that duration with `code: 'timeout'`. For any raw feed entry whose shape causes the board's response-mapping step to throw, `fetch` rejects with a Feed_Error whose `code` is `invalid-response`, never with the original unlabeled error.

**Validates: Requirements 1.18, 1.19**

### Property 8: Employers are processed in profile order, one `fetch` call per employer (with `timeoutMs`), and results are reported per employer

For any ordered list of valid Employer_Entries, the sequence of `type`/`slug` pairs passed to `Boards.get(type).fetch` equals the sequence of (resolved) entries in `profile.search.employers`; each is called exactly once, and every call's `query.timeoutMs` equals 20000.

**Validates: Requirements 2.4, 2.5, 2.15, 10.1**

### Property 9: Only cards passing Market_Match are merged, through `addJobs`, with `foundVia` recorded

For any set of Feed_Cards and any Market_Match predicate result, the jobs merged into `jobs.json` for that employer are exactly the Feed_Cards for which Market_Match is true, each merged via `Job_Store.addJobs` with `extra.foundVia` equal to `` `feed:${type}:${slug}` ``.

**Validates: Requirements 2.6**

### Property 10: No stored Feed_Job record ever contains a `description` field

For any run of `fetch_feeds.js` against any set of Feed_Cards, every record written to `jobs.json` for a Feed_Board lacks a `description` key.

**Validates: Requirements 2.7, 11.11**

### Property 11: New Feed_Jobs start as `new`, and a previously tracked `nativeId` is never altered

For any Feed_Card whose `` `${type}:${nativeId}` `` already exists as a job, re-running the fetch with that card present leaves the existing record's every field byte-for-byte equal to before the run; for any new Feed_Card that is merged, the resulting record's `status` is `'new'`.

**Validates: Requirements 2.8, 2.9**

### Property 12: The run summary's counts are internally consistent

For any run, for each employer in the summary, `matched >= added`, `alreadyTracked = matched - added`, and the printed totals equal the sum of the per-employer counts across all employers in the run.

**Validates: Requirements 2.10**

### Property 13: Missing or empty required profile fields block all network access and all writes

For any profile where `search.employers` is absent or `[]`, or `search.titles` is `[]`, running `runFeeds` sends zero HTTP requests, writes nothing to `jobs.json`, returns a JSON error naming the empty field, and (when run as the CLI) exits non-zero.

**Validates: Requirements 2.11, 2.12**

### Property 14: Exit/`ok` status reflects Feed_Errors only, never `empty-feed` warnings, and every employer is still attempted

For any run where zero employers produce a Feed_Error (regardless of how many produce an `empty-feed` warning), the run's `ok` is `true`. For any run where at least one employer produces a Feed_Error, every employer not skipped by a same-type rate limit is still attempted, `ok` is `false`, and an `empty-feed` warning never by itself changes `ok` from `true` to `false`.

**Validates: Requirements 2.13, 10.8, 10.9**

### Property 15: `validateEmployers` reports exactly the problems its rules define, including duplicate type+slug pairs by index, and never throws

For any value of `profile.search.employers` (including non-arrays, non-objects, missing fields, invalid `type`, invalid `slug`, blank `company` on a non-reference entry, non-string `location`, non-boolean `allInMarket`, duplicate `type`+`slug` pairs case-insensitively — each reported once, naming both entries' indexes — unknown keys, and a Catalogue_Reference with an unknown `ref`), and for any `catalogue`, `validateEmployers` returns without throwing, and the returned array contains a problem string for each such condition present and no problem string when none of the conditions hold for an otherwise well-formed entry.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9**

### Property 16: A missing employer-catalogue file is treated as empty, consistently

For any applicant folder without `scripts/lib/data/employer-catalogue.json` present, both `fetch_feeds.js` and `applicant.js show` behave exactly as they would with an existing, empty-array catalogue file (no error, no Catalogue_Reference resolves).

**Validates: Requirements 3.10**

### Property 17: `show`'s problems include every `validateEmployers`/`validateCommute` finding, and classify every `search.boards` id correctly

For any profile, the array `applicant.js show` prints under `problems` is a superset containing every string `validateEmployers(profile, catalogue)` and `validateCommute(profile)` return. For any raw `profile.search.boards` list containing any mixture of known browser ids, known Feed_Board ids, and unrecognized strings, `problems` contains a string for each Feed_Board id present (naming it and `search.employers`) and a separate string naming exactly the ids that are in neither the browser set nor the Feed_Board set — never the Feed_Board ids themselves — and `boards.available`/`boards.feed` in the output partition the registry's boards by kind.

**Validates: Requirements 3.11, 3.12, 13.2, 14.4, 14.5**

### Property 18: Catalogue_Reference resolution prefers the reference's own `location`/`allInMarket`

For any valid Catalogue_Reference whose catalogue entry has a `location` and/or `allInMarket`, resolving an entry that itself supplies `location` and/or `allInMarket` yields those override values; resolving one that omits them yields the catalogue entry's values.

**Validates: Requirements 3.13**

### Property 19: An employer with any validation problem is skipped, and every other valid employer still runs

For any list of Employer_Entries where some entries have at least one validation problem (including a duplicate type+slug pair) and others have none, `fetch_feeds.js` prints every problem for the invalid entries, sends no `fetch` call for them, and still processes every valid entry.

**Validates: Requirements 3.14, 3.7**

### Property 20: The catalogue loader validates required fields and reports duplicate names, before any HTTP request

For any JSON array where at least one entry lacks `name`, `type`, `slug`, or `company`, or where two entries share a case-insensitively equal `name`, `loadEmployerCatalogue` throws an error naming the file and identifying the offending entry's position or the duplicated name, and for any malformed-catalogue run of `fetch_feeds.js` zero HTTP requests are made before the process exits non-zero.

**Validates: Requirements 4.2, 4.3, 4.4**

### Property 21: Market_Match is title-matching AND (location-matching OR accepted-remote), with each sub-rule holding independently

For any card title and any list of configured titles, the card is title-matching if and only if at least one configured title's every whitespace-separated word appears as a whole word in the card title, case-insensitively (Requirement 5.1). For any Feed_Card, the workplace value used is `card.workplace`, else `card.workplaceHint`, else unknown (Requirement 5.2), and a known, unaccepted workplace value drops the card regardless of location or `allInMarket` (Requirement 5.3); with `search.workplace` absent, all three workplace types are accepted (Requirement 5.4). For any non-remote Feed_Card, location-matching is true if and only if the employer has `allInMarket: true`, or the card's location text contains, as a whole word and case-insensitively, the text before the first comma of at least one `profile.search.locations` entry (Requirements 5.6, 5.7); an accepted-remote card is location-matching unconditionally (Requirement 5.5). Overall, Market_Match is true if and only if the card is title-matching and either location-matching or accepted-remote (Requirement 5.9).

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.9**

### Property 22: An employer's `location` override replaces every one of its cards' location text before matching and storage; kept cards retain their workplace fields; `radiusMiles` never affects Market_Match

For any Employer_Entry with a `location` value, every Feed_Card produced for that employer has its `location` field equal to that value at the time Market_Match runs and at the time the card is passed to `Job_Store.addJobs`. For any kept Feed_Card, the `workplace` and `workplaceHint` fields on the resulting `jobs.json` record equal those on the card. For any profile with a `search.radiusMiles` value, Market_Match's outcome for a set of cards is identical whether `radiusMiles` is present, absent, or changed.

**Validates: Requirements 5.8, 5.10, 5.11**

### Property 23: A description-embedded street address near the job's city sets `resolvedAddress`/`addressResolved`/`addressSource`; its absence sets only `addressResolved: false`

For any new Feed_Job whose Feed_Card description contains a Street_Address near the job's city (per `extractStreetAddress`), the stored record has `resolvedAddress` equal to that address, `addressResolved: true`, and `addressSource: 'feed-description'`. For any new Feed_Job whose description contains no such address, the stored record has `addressResolved: false` and no `resolvedAddress`.

**Validates: Requirements 6.1, 6.2**

### Property 24: `destinationFor` chooses `city-centroid` only for a Feed_Job lacking a street address, and leaves every other job's destination/precision as before

For any job with neither `resolvedAddress` nor `address` and Strict_Mode off, `destinationFor(job, boardKind, cfg)` returns `precision: 'city-centroid'` with `destination` equal to the job's `location` text alone (no company prefix) if and only if `boardKind === 'feed'`; for the same job with `boardKind === 'browser'`, it returns the unchanged `` `${job.company}, ${job.location}` ``/`'zip-centroid'` pair. For any job (feed or non-feed) with `resolvedAddress` or `address` set, `destinationFor` and `judge` produce the same `precision`/`destination`/`reachable` outcome as before this feature.

**Validates: Requirements 6.3, 6.8**

### Property 25: `city-centroid` never yields a hard-unreachable verdict, whether measured live or re-judged, and a thrown routing error for an addressless Feed_Job becomes Provisional

For any routed or re-judged result with `precision: 'city-centroid'`, the recorded `reachable` is never `false`: it is `true` when the measured estimate is within the applicant's limit, and otherwise `null` with `needsAddress: true` and a `reason` starting with `"Provisional:"` naming the estimate (route not found, too many transfers, over the limit, or a thrown routing error). A Strict_Rejection (`precision: null`) re-judged for a different workplace is returned unchanged, since it carries no measured `minutes`.

**Validates: Requirements 6.4, 6.5, 6.10, 6.12**

### Property 26: `--set-address` always produces a `street`-precision, strict judgement that clears `needsAddress`, regardless of the prior record's shape

For any job — including one holding a Provisional_Record or a Strict_Rejection — running `check_commute.js --set-address <jobId> "<address>"` results in a stored commute record with `precision: 'street'`, judged by the same strict rule as any other street-precision job, and with `needsAddress` absent or `false`.

**Validates: Requirements 6.6, 13.8**

### Property 27: Remote jobs are always skipped by the Commute_Checker, in or out of Strict_Mode, and `jobs.js list --reachable`/`stats` exclude every non-`true` outcome including Strict_Rejections

For any job (feed or non-feed) with `workplace: 'remote'` or a location starting with "Remote", `check_commute.js`'s default-scope run does not route or write a `commute` object for it, regardless of `commute.requireStreetAddress`. For any set of jobs including some with `commute.needsAddress: true` (Provisional_Record or Strict_Rejection), `jobs.js list --reachable` lists none of them, listing only jobs with `commute.reachable === true`; `jobs.js stats` counts a Strict_Rejection only in `commute.noStreetAddress`, never in `unreachable` or `error`.

**Validates: Requirements 6.7, 6.9, 13.7, 13.11, 13.13, 13.14**

### Property 28: `commuteBadge` renders deterministically by precision and outcome

For any commute record, `commuteBadge` returns `'no street address'` for a Strict_Rejection, `` `${minutes}min...(city!)` `` for a reachable `city-centroid` record, `` `${minutes}min...(zip!)` `` for a reachable `zip-centroid` record, no suffix for a reachable `street` record, `` `X ${reason}` `` for `reachable: false` without `needsAddress`, and `` `? ${reason}` `` for any other (Provisional or error) record.

**Validates: Requirements 6.11**

### Property 29: `validateCommute` never throws and flags exactly a non-boolean `requireStreetAddress`

For any value assigned to `profile.commute.requireStreetAddress` (boolean, other primitive, object, or absent), `validateCommute` returns without throwing, and the returned array contains a problem naming `commute.requireStreetAddress` if and only if the value is present and is not a boolean.

**Validates: Requirements 13.1**

### Property 30: Strict_Mode makes zero Routes calls and stores a Strict_Rejection for any job lacking a street address, and an address arriving later brings the job back into the default scope of both scripts

For any job (feed or non-feed) without `resolvedAddress` or `address`, when `commute.requireStreetAddress` is `true`, `check_commute.js`'s default-scope run calls the injected `routeFn` zero times for that job and stores a record with `reachable: false`, `needsAddress: true`, `precision: null`, and a `reason` naming `commute.requireStreetAddress`. For any job holding a Strict_Rejection or Provisional_Record, once `resolvedAddress` is set (by `resolve_addresses.js` or by the Feed_Fetcher), that job is included in the next default-scope run of `check_commute.js` without `--all`, and is included in the next default-scope run of `resolve_addresses.js` when `addressResolved` is still `undefined`, regardless of which script ran first.

**Validates: Requirements 13.4, 13.5, 13.6, 13.9, 13.10**

### Property 31: Posting text is saved with source `feed` for every new Feed_Job with a non-empty description, a save failure never drops the job, and an empty description is listed under `noDescription` — all without touching already-tracked jobs or running screening

For any new Feed_Job whose Feed_Card has a non-empty description, after the fetcher run, `Posting_Text_Store.get` for that jobId returns text equal to that description (or its truncation), and the stored metadata's `source` is `'feed'`. For any run where `Posting_Text_Store.save` throws for a subset of newly added jobs, every one of those jobs still exists in `jobs.json` after the run and its jobId appears in a reported error, with every other employer and job still processed. For any new Feed_Job whose description is empty, the job exists in `jobs.json` and its jobId appears in the summary's `noDescription` list. For any job already tracked before a run, its posting text is byte-for-byte unchanged after the run, and no job's `job.screen` field is created or modified by `fetch_feeds.js`.

**Validates: Requirements 7.1, 7.3, 7.4, 7.5, 7.6**

### Property 32: Duplicate detection reuses `Job_Store.addJobs` unmodified, reports the pair without changing any status, and `company`/`ats`/`afterApply` are stored exactly as specified

For any Feed_Card and any pre-existing job sharing its `dupKey`, the resulting `possibleDuplicateOf` is set by `Job_Store.addJobs`'s existing logic, appears in the run summary's `possibleDuplicates` list alongside the pair's title/company/location, and no job's `status` differs from what it would be with duplicate detection disabled. The stored `company` on the Feed_Job equals the Employer_Entry's `company` field exactly. For any new Feed_Job, `job.ats` has `type` and `url`, with `reqId` present only when the source feed provided one, and every Feed_Board's `afterApply` is `[]`; `jobs.js show <jobId>` returns that `ats` object unchanged.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 9.1, 9.2, 9.5**

### Property 33: Each HTTP failure mode maps to its required Feed_Error code, with the right extra fields, and a rate limit on one type halts only that type

For any stubbed response, a 404 produces `code: 'not-found'`; a 429 produces `code: 'rate-limited'` carrying the `Retry-After` header value when the stub supplies one; any other non-2xx status produces `code: 'http-error'` carrying that status; a request that fails before a response produces `code: 'network'`; and a response that is not valid JSON, or valid JSON lacking the posting-list shape the board expects, produces `code: 'invalid-response'`. For any run where an employer of type T returns `rate-limited`, no later `fetch` call is made for any other employer whose type is also T in that run, and each such employer is reported as `skipped-after-rate-limit`.

**Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6, 10.7**

### Property 34: Every reported error identifies the employer, never leaks headers or `.env` values, and a failed employer writes nothing

For any Feed_Error produced during a run, the object reported in the run summary includes `company`, `type`, and `slug`, and contains no key or string value equal to any request header name/value or any value present in `process.env`; and for that employer, `Job_Store.addJobs` is never called, so nothing is written to `jobs.json` for it.

**Validates: Requirements 10.10, 10.11**

## Testing Strategy

Every test in this feature runs with no network access and no applicant profile on disk (Requirement 11.13): board tests call `fetch({ slug, company, timeoutMs, fetchImpl })` directly with a stub `fetchImpl`; registry tests call `Boards.buildRegistry(entries)` with in-memory module objects instead of reading `scripts/boards/`; `fetch_feeds` tests call the exported `runFeeds(ctx, { fetchImpl, catalogue })` with a hand-built `ctx` and an in-memory catalogue array; `check_commute.js` tests call `checkAndStore`/`destinationFor`/`judgeDestination` directly with a hand-built `cfg` and a stub `routeFn` that records its calls, never importing the module-level `getContext()`/`main()` path. The only code that touches the real filesystem is the `fetch_feeds` full-run tests, which use `fs.mkdtempSync` applicant folders exactly like `test/jobstore.test.js`/`test/applicant.test.js` do today.

**Unit and example tests** (`test/boards-greenhouse.test.js`, `test/boards-lever.test.js`, `test/boards-ashby.test.js`, `test/boards-registry.test.js`, `test/applicant-employers.test.js`, `test/fetch-feeds.test.js`, extension of `test/commute.test.js`):

- One fixture JSON response per ATS (a small, hand-written 2–3-job sample shaped like each vendor's real response, including an HTML `content` field for Greenhouse, a `lists` array for Lever, and a `workplaceType` for Lever and Ashby), parsed with a stub `fetchImpl`, asserting the resulting Feed_Cards' fields (title, description plain-text, `workplace`/`workplaceHint`, `ats.type`, `ats.reqId` absence).
- `globalThis.fetch` is monkey-patched for the duration of each feed test to throw, so a board or test path that forgets to inject `fetchImpl` fails loudly (Requirement 11.3).
- `Boards.buildRegistry`: a `kind: 'feed'` module missing `fetch` is rejected; one with `id`/`name`/`hosts`/`fetch` only is accepted and usable through `get`; `enabledIds` with and without `search.boards` excludes feed ids; `getBrowser` returns a browser board and throws for a feed id (example per Requirement 1.16, since the injection point itself — not a varying input — is what's being proven).
- The Feed_Template `scripts/boards/_template-feed.js` exists and is skipped by the loader like `_template.js` (Requirement 1.17); the Board_Registry loader never launches `playwright` (`require.cache` after any registry or `fetch_feeds` test includes no `playwright` module) and `pw.js`'s own existing test/behavior is unaffected by this feature (Requirement 2.2, 2.3 — a structural check, not a per-input property).
- `getContext()` is called only under `require.main === module` in both `fetch_feeds.js` and `check_commute.js`: a test that `require()`s either module and calls its exported function directly asserts no attempt was made to resolve an applicant from `process.argv`/env (Requirements 2.14, 13.16).
- `validateEmployers` is driven with one fixture per problem type from Requirement 3, plus a `Catalogue_Reference` fixture, plus the catalogue-path-override parameter (Requirement 4.6).
- `pw.js session`/`search`/`extractJobs`/`nextPage` reject a Feed_Board id with `Boards.getBrowser`'s message and a non-zero exit, and `pw.js session` run with no argument and `search.boards` holding only Feed_Board ids prints the "no browser board configured" message and exits non-zero (Requirements 14.1–14.3).
- `applicant.js show` is driven with `search.boards` containing an unknown id, a Feed_Board id, and a browser id in the same list, asserting `problems` and `boards.available`/`boards.feed` classify each correctly (Requirement 14.4, 14.5 — the formatting/shape is an example test; the underlying classification logic is Property 17).
- A long Feed_Card description (over the posting-text size cap) is saved and the resulting metadata's `truncated` flag is asserted true (Requirement 7.2 — delegated behavior, not this feature's own logic).
- `resolve_addresses.js`'s default scope is driven with a mixed job list (Feed_Job, browser-board job, Strict_Rejection job) asserting the Feed_Job is always excluded (even with `--all`) and the Strict_Rejection job is included when `addressResolved` is `undefined` (Requirements 13.9, 13.10, and the feed-skip note under Requirement 2).
- A full `fetch_feeds` run against an `fs.mkdtempSync` applicant folder: two employers (one Greenhouse, one Lever) with stubbed fixtures, one pre-existing non-feed job chosen to share a `dupKey` with one fetched card, asserting: new jobs land in `jobs.json` with no `description` field, posting text is saved with `source: 'feed'`, `possibleDuplicateOf` is set on the new job pointing at the pre-existing one, and a second run with the same fixtures adds nothing (`added: 0` for both employers).

**Property tests** (same files, hand-rolled randomized loops under `node:test`, no new dependency, each run at least 100 iterations and tagged with its feature name and property number, e.g. `// Feature: employer-ats-feeds, Property 21: Market_Match is title-matching AND (location-matching OR accepted-remote), with each sub-rule holding independently`): implement Properties 1–34 above. Generators: random ASCII/unicode job titles and configured-title lists for Property 21; random HTML fragments with nested tags and a mix of named/numeric entities for Property 5; random Employer_Entry objects (valid and with one injected defect, including a duplicate type+slug pair, at a time) for Property 15; random Feed_Card arrays with randomized `workplace`/`workplaceHint`/`location` combinations for Properties 6, 21, 22; random ordered employer lists with injected rate-limit/not-found/network/timeout/invalid-response stub outcomes for Properties 8, 14, 33, 34; random commute records (varying `precision`, `reachable`, `needsAddress`) fed through `judgeDestination`/`rejudge`/`commuteBadge` for Properties 25, 27, 28; random jobs with/without `resolvedAddress`/`address` and random `commute.requireStreetAddress` values for Properties 24, 30.
