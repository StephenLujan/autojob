# Design Document

## Overview

This feature adds a posting-text store and upgrades screening filters from card-text pre-filters to full-text verdict producers. Three new pieces of code carry the work:

- `scripts/lib/postingtext.js` — reads/writes `Posting_Text_File`s and their `jobs.json` metadata (`postingText`), with Safe_Job_Id mapping, the 200000-char Size_Cap, hash-gated overwrite, and atomic writes.
- `scripts/jobs.js text <jobId>` — a new subcommand that saves posting text from `--file` or stdin, built on the same store.
- `scripts/lib/filters.js` — gains `toVerdict`, which validates a filter's result and rejects the old `{ bucket, signals }` shape (there is no compatibility adapter), and `scripts/screen_jobs.js` is rewritten to build `Scanned_Text` (full text or Card_Text), call filters, verify evidence quotes, store `job.screen[<filterId>]`, and skip flagged `new` jobs under `--skip`.
- `scripts/pw.js`'s `read` action gains an auto-save step: when the current page's URL maps (through `scripts/lib/boards.js forUrl`) to a tracked jobId, it saves the page's full `innerText` through the store with `source: 'pw-read'`.
- `scripts/filters/clearance.js` is migrated to return Verdicts, and `scripts/filters/_template.js` is rewritten to show the Verdict interface.

Everything is plain Node/CommonJS, consistent with the rest of `scripts/`. No new dependencies.

Commute checking is out of scope and unchanged: `scripts/check_commute.js`, `scripts/lib/commute.js` and the `job.commute` and address fields it writes are never read or written by the new code. Posting text and screening results live in separate fields (`postingText`, `screen`) and a separate directory.

## Architecture

```
pw.js read ───┐
              ├──> lib/postingtext.js (save/get) ──> jobs.json (postingText metadata, atomic write via jobstore.writeJson)
jobs.js text ─┘                                  └─> applicants/<id>/jobs/text/<safeId>.txt (atomic tmp+rename)

screen_jobs.js
  ├─ lib/jobstore.js (loadJobs, statusOf, setStatus, saveJobs)
  ├─ lib/postingtext.js (get: text, hash, truncated)
  ├─ lib/filters.js (enabledFor -> list of Filter; toVerdict validates results)
  └─ filters/*.js (classify(input) -> Verdict)
```

`lib/postingtext.js` is the single source of truth for the on-disk text and its metadata shape; both `pw.js` and `jobs.js text` call its `save()`, and `screen_jobs.js` calls its `get()`. Neither caller touches `jobs.json` or the `text/` directory directly.

## Components and Interfaces

### `scripts/lib/postingtext.js`

```js
/**
 * applicants/<id>/jobs/text/<id>  — Posting_Text_Store.
 * Safe_Job_Id: every char outside [A-Za-z0-9._-] (including ':') is replaced
 * by %XX (percent-hex of its UTF-16 code unit), so the mapping is injective
 * and reversible, and file names never contain ':' or a path separator.
 */
const SIZE_CAP = 200000;

function safeJobId(jobId) { /* jobId -> file-safe id */ }
function unsafeJobId(safeId) { /* inverse of safeJobId */ }
function textPath(paths, jobId) { /* paths.jobsDir/text/<safeJobId(jobId)>.txt */ }
function hashOf(text) { /* sha256 hex of text */ }

/**
 * Read the stored text for jobId, trusting it only when the Posting_Text_File
 * exists AND its hash matches the job's stored metadata.hash.
 * Returns { text, length, truncated, hash } or null when no trustworthy text exists.
 */
function get(paths, jobs, jobId) { ... }

/**
 * Save `rawText` as the posting text for jobId with the given source
 * ('pw-read' | 'manual' | 'feed'; any other value throws). Truncates to SIZE_CAP, hashes the saved text,
 * writes applicants/<id>/jobs/text/<safeId>.txt atomically (tmp + rename,
 * tmp removed on any failure, existing file/metadata untouched on failure),
 * and updates postingText metadata on every jobs.json record sharing jobId
 * (via jobstore.saveJobs, which uses jobstore.writeJson's atomic write).
 *
 * Returns { jobId, length, truncated, changed } where `changed` is true iff
 * the saved hash differs from the previously stored hash (or none existed).
 * Throws if rawText is empty/whitespace-only, or if jobId matches no record.
 */
function save(paths, jobs, jobId, rawText, source) { ... }

module.exports = { SIZE_CAP, safeJobId, unsafeJobId, textPath, hashOf, get, save };
```

Save algorithm (Requirements 3, 4, 5, 6):

1. Look up all `jobs.json` records with this `jobId`; if none, throw `Unknown jobId "<id>"`.
2. If `rawText.trim()` is empty, throw (caller maps this to a non-zero exit; the file and metadata are untouched because nothing below has run yet).
3. `truncated = rawText.length > SIZE_CAP`; `saved = truncated ? rawText.slice(0, SIZE_CAP) : rawText`.
4. `hash = hashOf(saved)`; `length = saved.length`.
5. Read `prevHash` from the first matching record's `postingText.hash` (or `undefined`).
6. `changed = prevHash === undefined || prevHash !== hash`.
7. Decide whether the file needs (re)writing: `changed` is true, OR the file is missing on disk (self-healing per Requirement 6.3) even when the hash is unchanged.
8. If the file needs writing: write to `<path>.tmp` in the same directory, then `fs.renameSync` to the final path. On any error, `fs.unlinkSync` the tmp file if present, re-throw, and do not touch metadata (steps 9+ never run).
9. Build the new `postingText` object for every matching record: `{ hash, length, source, fetchedDate: localDate(), truncated, textChangedDate: changed ? localDate() : (existing.textChangedDate) }`. `fetchedDate` always advances; `textChangedDate` only advances when `changed`.
10. `jobstore.saveJobs(paths, jobs)` (atomic write of the whole array).
11. Return `{ jobId, length, truncated, changed }`.

`get()` algorithm (Requirement 6):

1. Find the first record with this `jobId`; if none or it has no `postingText`, return `null`.
2. If the `Posting_Text_File` does not exist on disk, return `null` (no throw).
3. Read the file; if `hashOf(fileText) !== postingText.hash`, return `null` (don't trust a file that doesn't match its recorded hash — covers both corruption and a stale file left after metadata was reset).
4. Otherwise return `{ text: fileText, length: postingText.length, truncated: postingText.truncated, hash: postingText.hash }`.

### `scripts/pw.js` — `read` action

```js
case 'read': {
  const text = (await target.evaluate(()=>document.body.innerText||'').catch(()=> '')); // full text, uncapped
  result = { ok: true, text: text.slice(0, 6000) }; // unchanged 6000-char print cap
  const board = Boards.forUrl(safeUrl(page));
  if (board) {
    const jobs = S.loadJobs(ctx.paths);
    const nativeId = board.nativeIdFromUrl ? board.nativeIdFromUrl(safeUrl(page)) : null;
    const jobId = nativeId ? `${board.id}:${nativeId}` : null;
    const job = jobId && jobs.find(j => j.jobId === jobId);
    if (job) {
      try {
        const r = PostingText.save(ctx.paths, jobs, job.jobId, text, 'pw-read');
        result.postingText = { saved: true, length: r.length, truncated: r.truncated, changed: r.changed };
      } catch (e) {
        result.postingText = { saved: false, error: e.message };
      }
    }
  }
  break;
}
```

Requirement 1.1 says "a page whose URL a Board module maps to a jobId present in jobs.json" — this needs each board module to expose a way to recover the native id from a URL. Boards already provide `jobUrl(nativeId) -> url`; the simplest, lowest-risk addition is a `nativeIdFromUrl(url)` optional field (default: regex-extract the last path segment of `jobUrl`'s own pattern isn't reliable across boards, so boards that want auto-save implement it explicitly; boards without it simply never auto-save, which satisfies 1.3 by construction — no match, no change). This is a new optional board field, additive and backward compatible; existing boards are unaffected until they opt in.

If no `board`, no `nativeIdFromUrl`, no resulting `jobId`, or no matching job: `result.postingText` is not set at all, and the `text/` directory and `jobs.json` are untouched (Requirement 1.3).

### `scripts/jobs.js text <jobId> [--file <path>]`

```js
case 'text': {
  const jobId = argv[1];
  const fileFlagIdx = argv.indexOf('--file');
  const raw = fileFlagIdx !== -1
    ? fs.readFileSync(argv[fileFlagIdx + 1], 'utf8')
    : fs.readFileSync(0, 'utf8'); // stdin
  const jobs = S.loadJobs(ctx.paths);
  try {
    const r = PostingText.save(ctx.paths, jobs, jobId, raw, 'manual');
    out({ ok: true, ...r });
  } catch (e) {
    out({ ok: false, error: e.message });
    process.exitCode = 1;
  }
  break;
}
```

`PostingText.save` already throws a message that names the jobId (`Unknown jobId "<id>"`) and rejects whitespace-only text, satisfying Requirements 2.4–2.5 without duplicating validation in `jobs.js`.

### Verdict model (`scripts/lib/filters.js`)

```js
/** @typedef {{ quote: string, rule: string, field?: 'company'|'location'|'source' }} EvidenceItem */
/* field absent: quote is a substring of scannedText. field set: quote is a substring of job[field]. */
/** @typedef {{ verdict: 'clear'|'flagged'|'unverified', evidence: EvidenceItem[] }} Verdict */
/**
 * Validate one filter's classify() result and return it as a Verdict.
 * The old { bucket, signals } shape is not accepted: a filter that returns
 * it fails loudly instead of being silently converted.
 */
function toVerdict(filterModule, rawResult) {
  if (!rawResult || !['clear', 'flagged', 'unverified'].includes(rawResult.verdict)) {
    throw new Error(`Filter "${filterModule.id}" must return { verdict: 'clear'|'flagged'|'unverified', evidence: [...] } (see scripts/filters/_template.js)`);
  }
  return { verdict: rawResult.verdict, evidence: Array.isArray(rawResult.evidence) ? rawResult.evidence : [] };
}
module.exports = { ...existing, toVerdict };
```
`enabledFor`/`get`/`list`/`ids` are unchanged. The registry check (Requirements 9.1, 9.2) becomes: a filter module must have `id`, `name` and `classify`, and must not declare `buckets`; a module that declares `buckets` is rejected at load with an error naming the filter and pointing at `_template.js`. A `flagged` result with no evidence is not a thrown error: the Screen_Runner records it as `unverified` with a note (Requirement 9.3).
### `scripts/filters/clearance.js`

`classify(input)` changes signature from `job =>` to `(input) =>` where `input` is `{ job, scannedText, cardOnly, truncated, options }` (see Screen_Runner below), and the function returns `{ verdict, evidence }` (Requirement 11.1). The `buckets` table is removed.
Logic, reusing the existing regexes:

- Run `ACTIVE_PAT`, `OBTAIN_PAT`, `CLEAR_STRONG`/`CLEAR_CONTEXT`/`TITLE_CLEAR` (sig), `CORRIDOR`, `cj` (ClearanceJobs source) against `scannedText` with `NON_SECURITY_CLEAR` phrases stripped first (unchanged behavior, Requirement 11.4).
- `active` match → `flagged`, evidence quote = the exact matched substring from `ACTIVE_PAT.exec`.
- `obtain` match (and not `active`) → `unverified`, evidence quote = the `OBTAIN_PAT` match (covers "able to obtain", Requirement 11.3).
- `sig` (and not `active`/`obtain`) → `unverified`, evidence quote = the matched phrase.
- No textual signal, but (`cj` or `CORRIDOR.test(job.location)`) → `unverified`, evidence = `{ quote: job.location || source, rule: 'corridor-or-cj-source' }`. This fires whether or not the input is card-only (Requirement 11.5). The quote comes from the job record, not the scanned text. The runner's quote check applies only to `flagged` verdicts, so an `unverified` verdict with this evidence is never downgraded.
- No signal, full (non-truncated, non-card-only) text, no corridor/CJ fallback → `clear`, `[]` (Requirement 7.4).
- No signal, `cardOnly` or truncated, no corridor/CJ fallback → `unverified`, `[]` (Requirement 8.3/8.5).

### `scripts/filters/_template.js`

Rewritten to document the Verdict interface:

```js
module.exports = {
  id: 'example',
  name: 'Example filter',
  description: 'One line: what it screens for.',
  // classify receives { job, scannedText, cardOnly, truncated, options } and
  // returns a Verdict: { verdict: 'clear'|'flagged'|'unverified', evidence }.
  // scannedText is the job title + full posting text, or (cardOnly=true)
  // just title/company/location/cardText when no posting text is saved yet.
  // `flagged` REQUIRES at least one evidence item whose `quote` is an exact
  // substring of scannedText — screen_jobs.js downgrades a flagged verdict
  // with a non-matching quote to `unverified`.
  // `options` is profile.search.filterOptions['example'] (or {}). A filter gets
  // nothing else from the profile and must not load the profile itself.
  classify: ({ job, scannedText, cardOnly, truncated, options }) => {
    const m = /disqualifier/i.exec(scannedText);
    if (m) return { verdict: 'flagged', evidence: [{ quote: m[0], rule: 'disqualifier' }] };
    return { verdict: cardOnly || truncated ? 'unverified' : 'clear', evidence: [] };
  },
};
```

The template has no `buckets` table. Its header comment says that a filter declaring `buckets` is rejected.

### `scripts/screen_jobs.js`

`screen_jobs.js` loads the profile once at startup (as it does today through `getContext()`) and defines:
```js
const filterOptionsFor = id => ((ctx.profile.search || {}).filterOptions || {})[id] || {};
```
A filter therefore receives only its own options block. Tests call `classify` or the extracted screening helper with `options` given directly.
```js
const PostingText = require('./lib/postingtext');

function scannedInputFor(job) {
  const stored = PostingText.get(ctx.paths, jobs, job.jobId); // null if untrustworthy/missing
  if (stored && !stored.truncated) {
    return { scannedText: `${job.title || ''}\n${stored.text}`, cardOnly: false, hash: stored.hash };
  }
  if (stored && stored.truncated) {
    return { scannedText: `${job.title || ''}\n${stored.text}`, cardOnly: false, hash: stored.hash, truncated: true };
  }
  const cardText = [job.title, job.company, job.location, job.cardText].filter(Boolean).join(' | ');
  return { scannedText: cardText, cardOnly: true, hash: null };
}

function needsRescreen(job, filterId) {
  const prev = job.screen && job.screen[filterId];
  if (!prev || typeof prev.verdict !== 'string') return true; // none, or stored in the old bucket format
  const input = scannedInputFor(job);
  if (prev.hash === null && input.hash !== null) return true;       // text now exists where it didn't
  if (prev.hash !== null && input.hash !== prev.hash) return true;  // text changed
  return false;
}
```

Selection (Requirement 8.6/8.7, replacing the current `filters.some(f => !(j.screen && j.screen[f.id]))` clause):

```js
return S.statusOf(j) === 'new' && filters.some(f => needsRescreen(j, f.id));
```

(`--all` keeps bypassing this and re-screens unconditionally, as today.)

Per-job, per-filter loop:

```js
const input = scannedInputFor(job);
const raw = f.classify({ job, scannedText: input.scannedText, cardOnly: input.cardOnly, truncated: !!input.truncated, options: filterOptionsFor(f.id) });
let v = Filters.toVerdict(f, raw);
if (v.verdict === 'flagged') {
  const ok = v.evidence.some(e => e.quote && (e.field ? String(job[e.field] || '').includes(e.quote) : input.scannedText.includes(e.quote)));
  if (!ok) v = { verdict: 'unverified', evidence: [], note: `filter ${f.id} returned a flagged verdict without a verifiable quote` };
}
job.screen = { ...(job.screen || {}), [f.id]: { ...v, hash: input.hash } };
```

Skip logic (Requirement 10):

```js
const flaggedBy = targets.filter(job => S.statusOf(job) === 'new' &&
  filters.some(f => (job.screen[f.id] || {}).verdict === 'flagged'));
for (const job of flaggedBy) {
  if (!doSkip) continue;
  const hit = filters.map(f => ({ f, v: job.screen[f.id] })).find(({ v }) => v && v.verdict === 'flagged');
  const quote = hit.v.evidence[0] ? hit.v.evidence[0].quote : '(no quote)';
  S.setStatus(ctx.paths, jobs, job.jobId, 'skipped', { note: `filter ${hit.f.id}: ${quote}` });
}
```

`setStatus` already re-reads `jobs` and guards duplicates (first-match wins per jobId group) and is idempotent-by-status (Requirement 10.4: a job appears once in `flaggedBy`, so `setStatus` runs once for it regardless of how many filters flagged it — iteration is over jobs, not over filter hits). Reporting (printing flagged jobs with quotes, and the "`--skip` marks them skipped" hint when not in skip mode) follows the existing per-filter console block, now keyed on `verdict` instead of `bucket`.

## Data Models

`jobs.json` record additions:

```js
{
  // ...existing fields...
  postingText: {
    hash: "sha256-hex",
    length: 18234,
    source: "pw-read" | "manual" | "feed",
    fetchedDate: "2025-01-15",
    truncated: false,
    textChangedDate: "2025-01-15",
  },
  screen: {
    "<filterId>": {
      verdict: "clear" | "flagged" | "unverified",
      evidence: [{ quote: "...", rule: "..." }],
      hash: "sha256-hex" | null, // null when this verdict was made on Card_Text
      note: "...", // only present when screen_jobs.js downgraded a bad quote
    }
  }
}
```

New file layout: `applicants/<id>/jobs/text/<safeJobId>.txt` — one plain-text file per job, UTF-8, no trailing structure (just the saved, possibly-truncated, posting text).

## Error Handling

- `postingtext.save` throws synchronously for unknown jobId and empty/whitespace text; callers (`pw.js`, `jobs.js text`) catch and translate (`pw.js` into `postingText.saved=false`, `jobs.js text` into a non-zero exit + JSON error).
- Atomic write failures (`fs.writeFileSync`/`fs.renameSync` on the `.tmp` file) are caught inside `save`, the `.tmp` file is removed with a best-effort `fs.unlinkSync` wrapped in `try/catch`, and the original error re-throws so the caller sees it — metadata is never updated in this path (Requirement 5.2).
- `postingtext.get` never throws for a missing or hash-mismatched file; it returns `null`, and `screen_jobs.js` treats `null` the same as "no posting text" (card-only).
- A filter module throwing inside `classify` is not swallowed — it surfaces as an uncaught error, consistent with the existing behavior (a buggy filter should fail loudly, not silently mis-score jobs).
- A `flagged` Verdict with no evidence, or whose quotes are in neither `scannedText` nor the named job field, is downgraded to `unverified` by `screen_jobs.js` rather than trusted (Requirements 7.3, 9.3).
- A filter result that is not a valid Verdict, or a filter module that declares `buckets`, throws an error naming the filter (Requirements 9.1, 9.2). Stored `job.screen[...]` entries in the old bucket format are ignored and recomputed (Requirement 9.4).
- Commute_Data is never read or written by the posting text store or the Screen_Runner (Requirement 9.5).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Safe_Job_Id is injective and reversible, and excludes reserved characters

For any two jobId strings, if they are different, their Safe_Job_Id values are different; for any jobId string, decoding its Safe_Job_Id recovers the original jobId exactly, and the Safe_Job_Id never contains `:`, `/`, or `\`.

**Validates: Requirements 3.7**

### Property 2: Save truncates deterministically and records the cap correctly

For any text and any jobId with an existing record, saving sets the stored text to the first `Size_Cap` characters of the input when the input is longer than `Size_Cap`, or to the input unchanged otherwise; `truncated` is `true` exactly in the first case and `false` exactly in the second; `hash` and `length` are computed from the stored (post-truncation) text.

**Validates: Requirements 3.3, 3.4, 4.1, 4.2, 4.3, 4.4**

### Property 3: Metadata update is governed by hash equality, not text equality

For any jobId, an initial save sets `textChangedDate` to that save's date. For any two consecutive saves of the same jobId, if the second save's (post-truncation) text hashes the same as the first, the Posting_Text_File and `textChangedDate` are left unchanged by the second save while `fetchedDate` advances to the second save's date; if the hashes differ, the Posting_Text_File is replaced with the new text and `textChangedDate` advances.

**Validates: Requirements 3.5, 3.6, 5.3, 5.4, 5.5**

### Property 4: Metadata is applied to every record sharing a jobId

For any set of `jobs.json` records that share the same jobId, saving posting text for that jobId sets an identical `postingText` object on every one of those records.

**Validates: Requirements 3.2**

### Property 5: A failed write never corrupts existing state

For any jobId with an existing Posting_Text_File and metadata, if the underlying write or rename fails, after the failed save no `.tmp` file remains in the text directory, the existing Posting_Text_File's bytes are unchanged, and the stored metadata is unchanged.

**Validates: Requirements 5.1, 5.2**

### Property 6: Retrieval never trusts an unverifiable file

For any jobId, `get` returns no text (without throwing) whenever the Posting_Text_File is absent, or whenever a file is present but its hash does not match the jobId's stored metadata hash; `get` returns the stored text whenever the file is present and its hash matches.

**Validates: Requirements 6.1, 6.2, 6.4**

### Property 7: Save self-heals a missing file when metadata is already current

For any jobId whose stored metadata hash already equals the hash of the text being saved, if the Posting_Text_File is missing from disk, saving writes the file again with that text.

**Validates: Requirements 6.3**

### Property 8: Rejected input leaves stored state untouched

For any jobId, attempting to save a string that is empty or contains only whitespace characters leaves any existing Posting_Text_File and metadata unchanged and signals failure; attempting to save for a jobId absent from `jobs.json` likewise changes nothing and signals failure naming that jobId.

**Validates: Requirements 2.4, 2.5**

### Property 9: Save and command output report consistent, correctly-shaped results

For any successful save (through the store directly, through `jobs.js text`, or the pure helper that builds `pw.js read`'s `postingText` summary), the reported result includes `length` equal to the stored text's character count, `truncated` matching whether the input exceeded `Size_Cap`, and `changed` equal to whether the stored hash differs from the hash before the save.

**Validates: Requirements 1.2, 2.3**

### Property 10: `pw.js read` always returns its capped text and never mutates state on an unmapped page

For any page whose URL does not map through a Board to a jobId present in `jobs.json`, running `read` returns the first 6000 characters of the page's visible text and leaves the `text` directory and `jobs.json` unchanged; this holds regardless of whether the save step would have failed.

**Validates: Requirements 1.3, 1.4, 1.5**

### Property 11: Every accepted Verdict has a well-formed shape
For any Filter and any input it classifies, the Verdict produced by `toVerdict` has `verdict` equal to one of `clear`, `flagged`, or `unverified`, and `evidence` is an array. After the Screen_Runner has processed it, every stored `flagged` verdict has at least one evidence item.
**Validates: Requirements 7.1, 7.2, 9.1, 9.3**
### Property 12: Filters outside the verdict interface are rejected
For any Filter result that lacks a valid `verdict` (including a `{ bucket, signals }` result) and for any filter module that declares `buckets`, `toVerdict` or the registry throws an error that names the filter id.
**Validates: Requirements 9.1, 9.2**
### Property 13: Screen_Runner never trusts an unverifiable flagged quote

For any Filter result with `verdict: 'flagged'`, if it has no evidence items or none of their `quote` values is a substring of the Scanned_Text that was passed to the filter (or of `job[field]` for an item that names a `field`), `screen_jobs.js` stores the job's verdict for that filter as `unverified` with a note naming the filter, instead of `flagged`.
**Validates: Requirements 7.3, 9.3**

### Property 14: Scanned_Text scope matches text availability, and incomplete scope never reads as clean

For any job with untruncated posting text, the Scanned_Text passed to every Filter is the job title followed by the full posting text, and `cardOnly` is `false`. For any job with no posting text, the Scanned_Text is the Card_Text and `cardOnly` is `true`. For any Filter given card-only or truncated input that finds no matching rule, the Filter returns `unverified`, never `clear`; for any Filter given complete (non-card-only, non-truncated) input that finds no matching rule, the Filter returns `clear` with empty evidence.

**Validates: Requirements 7.4, 8.1, 8.2, 8.3, 8.5**

### Property 15: A matching rule under card-only input still flags with its quote

For any card-only Scanned_Text that contains a Filter's trigger phrase, the Filter returns `flagged` with that phrase as an Evidence_Item quote.

**Validates: Requirements 8.4**

### Property 16: Stored verdicts carry the correct scanned-text hash

For any job and Filter, after `screen_jobs.js` screens that job, `job.screen[filterId].hash` equals the hash of the posting text that was scanned, or `null` when only Card_Text was scanned.

**Validates: Requirements 7.5**

### Property 17: Jobs are re-screened exactly when their scope or text has moved on

For any job whose stored verdict for a Filter was made on card-only input (hash `null`) and that now has posting text, the next `screen_jobs.js` run without `--all` re-screens that job with that Filter. For any job whose posting text hash differs from the hash stored with its verdict for a Filter, the next run without `--all` re-screens that job with that Filter. For any job whose stored verdict's hash equals its current posting-text hash (or lack thereof), the next run without `--all` does not re-screen that job with that Filter. For any job whose stored entry for a Filter is not in the verdict format, the next run re-screens it.
**Validates: Requirements 8.6, 8.7, 9.4**

### Property 18: Skip mode changes status exactly for newly flagged jobs, once each

For any job with status `new`, running `screen_jobs.js --skip` sets its status to `skipped` if and only if at least one enabled Filter's verdict for it is `flagged`; a job flagged by more than one Filter is transitioned exactly once. Without `--skip`, no job's status changes regardless of any Filter's verdict.

**Validates: Requirements 10.1, 10.2, 10.4, 10.5**

### Property 19: A skip note names the triggering filter and its first quote

For any job transitioned to `skipped` by `--skip`, the recorded status note includes the id of a Filter that returned `flagged` for it and the `quote` of that Filter's first Evidence_Item.

**Validates: Requirements 10.3**

### Property 20: The Clearance_Filter's verdict follows the clearance-language ladder

For any Scanned_Text containing active/day-one clearance language (as matched by the existing `ACTIVE_PAT`), the Clearance_Filter returns `flagged` with the matched text as a quote. For any Scanned_Text containing non-active clearance language such as "able to obtain" and no active/day-one language, it returns `unverified` with the matched text as a quote. For any Scanned_Text containing only non-security uses of "clearance" (e.g. "customs clearance") and no other clearance signal, those phrases do not cause a `flagged` or `unverified` verdict. For any job whose location is in the defense corridor or whose source is ClearanceJobs, with no clearance language in the Scanned_Text, the filter returns `unverified` with the location or source as the evidence quote, whether or not the input is card-only.
**Validates: Requirements 11.2, 11.3, 11.4, 11.5**
### Property 22: A filter receives only its own options
For any profile with a `search.filterOptions` object and any enabled Filter, the `options` the Filter is called with is deeply equal to `filterOptions[<filterId>]` when that entry exists and to an empty object otherwise, and no other profile field is passed to the Filter.
**Validates: Requirements 8.8, 8.9**
### Property 21: Screening and saving posting text never change commute data
For any job record with a `commute` object, saving posting text for it and running the Screen_Runner (with or without `--skip` and `--all`) leaves `job.commute` and the job's address fields deeply equal to their earlier values.
**Validates: Requirements 9.5**

## Testing Strategy

**Unit tests** (`test/postingtext.test.js`, extensions to `test/jobstore.test.js` or a new `test/filters.test.js`):
- Safe_Job_Id examples with `:`, `/`, `\`, unicode characters; round-trip a hand-picked set.
- One save → file exists at the expected path with expected content; metadata fields all present.
- Filter registry: a filter returning `{ bucket, signals }` is rejected, a filter declaring `buckets` is rejected, and a `flagged` result without evidence is stored as `unverified`.
- Commute guarantee: a job with a `commute` object keeps it unchanged after a text save and a screening run (Requirement 12.5).
- Clearance_Filter: one flagged example with a real posting snippet, one clear example, one card-only unverified example, one non-security "clearance" example (Requirement 12.3).
- `--skip` integration example: a small `jobs.json` fixture with one flagged and one clear job, run the runner, assert only the flagged one becomes `skipped` (Requirement 12.4).
- All tests build their applicant paths under `fs.mkdtempSync` (matching the existing pattern in `test/jobstore.test.js`/`test/applicant.test.js`) so real applicant folders are never touched (Requirement 12.6).

**Property tests** (same files, written as hand-rolled randomized loops under `node:test`, with no new dependency): implement Properties 1–22 above, each run at least 100 iterations, each test tagged with its feature name and property number, e.g. `// Feature: posting-text-screening, Property 3: Metadata update is governed by hash equality, not text equality`.

Property-to-test mapping follows the property list one-to-one; `pw.js`'s own CDP interaction (Property 10) is tested by extracting the "is this URL mapped to a tracked job" + "build result.postingText" logic into a small pure helper that the property test drives directly, rather than exercising a real browser.
