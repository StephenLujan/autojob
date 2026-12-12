---
inclusion: auto
name: Adding a job board
description: Developer task: write or repair a board module, its steering doc and their parser tests. Load only when building or repairing a job board integration itself, not when searching or applying on a board that works.
---
# Adding a job board

**Feature freeze.** No new screening filters, feed boards or address modes until
a cheap model passes the practice trials. Each one adds rules every session must
carry. Repairing a board is not affected. If asked for a frozen feature, say so
and ask the maintainer first.

A board is two files plus a README row. No other script or doc names a specific
board, so everything picks up a new board automatically.

| File | Contents |
|---|---|
| `scripts/boards/<id>.js` | Board module: search URL, job URL, result-card parser, sign-in check, anti-bot and expired-listing text, pacing, apply-type detection. Start from `scripts/boards/_template.js`. |
| `.kiro/steering/board-<id>.md` | What an agent needs to use the board: judgment and procedure (sign-in, the wall and what clears it, search tips, its own apply form, known failure modes). Template below. |
| `README.md`, "Job boards" table | One row. |

`scripts/boards/indeed.js` and `board-indeed.md` are the worked example.

**Choosing `<id>`:** lowercase letters, digits and hyphens, short and stable
(`linkedin`, `ziprecruiter`, `md-workforce`). Job ids are `<id>:<native id>`, so
never rename a board once jobs from it are tracked.

The module holds only mechanical things (URLs, card parsing, recognizing walls
and expired listings) as data and small functions — no decision logic, because
Kiro decides. Employer ATS knowledge stays in the `ats-<id>.md` files, and
generic procedure stays in `job-search.md` and `job-application.md`; if a board
needs a step they lack, add a short "see the board doc" hook there instead of
copying the procedure.

## Steps

1. **Check the terms.** Read the board's terms of use. If they forbid automated
   access outright, tell the user before building anything. Either way, keep a
   person in the loop and pace conservatively. The module's `terms` record
   (`{ url, reviewed, permitted }`) is filled in by the PERSON who read the
   terms: the URL, the date they read it (`YYYY-MM-DD`), and in a few words what
   automated use the terms permit. Leave it `null` until then; never fill
   `reviewed` or `permitted` yourself. While `reviewed` is `null`,
   `applicant.js show` and `start.js` list the board under `notes`.
2. **Explore the board** in the applicant's Chrome: `launch_chrome.js`, have the
   user sign in by hand, then `pw.js goto`, `read`, `scan` and
   `probe "<visible text>"`. Find:
   - a page that only works when signed in (`accountUrl`), and where it
     redirects when signed out (`signedOutUrl`);
   - the results URL format: query, location, radius, sort by newest;
   - a stable job URL, and the board's native job id in it;
   - the result-card markup (`probe "<a job title on the page>"` shows tags, ids
     and `data-` attributes);
   - the next-page control;
   - the wording of the anti-bot wall and of an expired/closed listing;
   - how a job page tells the board's own apply form apart from "apply on
     company site".
3. **Write the module.** Copy `scripts/boards/_template.js` to
   `scripts/boards/<id>.js` and fill it in. In-page functions (`extractCards`,
   `applyType`) run inside the browser and must be self-contained;
   `extractCards` must return `nativeId`; store a clean `url` with tracking
   parameters stripped; start `pageDelayMs` conservative (4–8 s or more) and
   raise it if walls appear. The optional fields, each documented in
   `_template.js`:
   - `searchFormUrl` instead of `searchUrl`, when results can't be opened by URL;
     the board doc then explains the form. `loginUrl` plus an in-page
     `signedIn()` check, when the URL alone can't tell. `showsIdentity: true`
     when the account page shows the applicant's name, so `start.js` can stop on
     the wrong account.
   - `actions`: named in-page helpers run with `pw.js boardAction <id> <name>` —
     use these instead of asking agents to paste JavaScript. A fixed sequence can
     be declared as data, `{ args, steps: [...] }`, with the step types in
     `scripts/lib/boardsteps.js` (`mwejobs.js` has examples).
     `searchAction: '<name>'` makes `pw.js search <id>` run one. Mark a new
     sequence "not yet run on the live site" in the board doc until it has been.
   - `healthCheck`: an in-page function checking, on the signed-in account page,
     the elements the module relies on, returning `{ ok, missing }`. Pick stable
     ids or `data-testid`s. `start.js` stops with `layout-changed` (exit 4) when
     `ok` is false. `noResultsText`: the page text of a search with no matching
     jobs; without it, `extractJobs` with no cards and no wall also stops with
     `layout-changed`.
   - Guards: `dailyPageBudget` (default 150 pages a day), `wallCooldownMs` /
     `wallCooldownMaxMs` (default 15 minutes after a wall, doubling to 4 hours),
     `batchStopAfterWalls` (Indeed 2 — from that many walls in a day,
     `resolve_addresses.js` and `verify_shortlist.js` load no more of the board's
     pages until midnight), and `loginFailedText` for a board with its own login,
     which turns on the 24-hour login guard.
   - For a board with its own apply form: `submitSelectors` (its final-Submit
     controls, which every click action refuses) and `successText` or
     `successUrl` (how `pw.js submit` recognizes the confirmation page);
     `afterApply` for follow-ups every applied job from this board needs.
   - `nativeIdFromUrl(url)` lets `pw.js read` save a tracked job's page text
     automatically (Indeed provides it; MWEJobs does not). Without it, text comes
     from `jobs.js text <jobId> --file <path>`.
   - Credentials for a board's own login go in the applicant `.env` as
     `<BOARD>_USERNAME` / `<BOARD>_PASSWORD`, typed with `pw.js fillSecret`.
     Never open the `.env` to read them.
4. **Check it loads:**
   `node -e "console.log(require('./scripts/lib/boards').get('<id>'))"`. The
   registry rejects a module whose `id` doesn't match its file name, or that
   lacks a required field.
5. **Test on the live board.** These steps only read; nothing is submitted.
   - `pw.js session <id>` reports `signedIn: true`;
     `pw.js search <id> "<title>" "<location>"` shows results with
     `blocked: false`; `pw.js extractJobs` scrapes as many cards as are on
     screen; `pw.js nextPage` reports `changed: true` and `extractJobs` then adds
     jobs. Spot-check 3 jobs with `jobs.js show <id>:<native id>`.
   - `resolve_addresses.js <jobId> <jobId>` finds addresses or reports "no street
     address" (some boards never show them — say so in the board doc), and
     records `postingText` and `applyType`. `verify_shortlist.js <jobId>` gives a
     sensible apply type.
   - Afterwards set test jobs the applicant shouldn't see to
     `skipped --note "board test"`.
   - **Capture fixtures** for the parser tests, one page at a time while that
     page is open: `pw.js saveFixture <board>-results --board <id>` on a results
     page (it also saves the parsed cards), and `pw.js saveFixture <name>` on the
     signed-in account page and a job page. It scrubs scripts, styles, form
     values and the applicant's personal data into placeholders, and writes to
     `applicants/<applicant>/fixtures-staging/` only. It prints counts, never
     values; **every `residual` count must be 0.** A PERSON then reviews a staged
     fixture for personal data before it is copied to `test/fixtures/boards/` and
     committed, because a saved-jobs or application list can still name
     employers. Never copy one yourself.
   - Add parser tests to `test/browser/board-parsers.test.js`: card fields equal
     to the `.cards.json`, `healthCheck` passing on the account page, and
     `blockedText` / `expiredText` / `noResultsText` matching only their pages.
     For a page nobody captured (a wall, an expired job, no results) write a
     small synthetic page starting with
     `<!-- synthetic, not captured: <what it imitates and from which source> -->`.
6. **Write `.kiro/steering/board-<id>.md`** from the template below, recording
   what you observed, dated, not guesses.
7. **Register it.** Add the README row, and `<id>` to `search.boards` in each
   profile that should use it.
8. **Commit** the module, the board doc, the README and the tests, plus the
   fixtures a person reviewed. Never other applicant data.

**Fixing a broken board** (stop `layout-changed`, exit 4; a wrong sign-in check;
new wall wording) is developer work. An agent that hits `layout-changed` during a
search or an application reports it and stops; it never improvises selectors.
Repeat steps 2 and 5 for the broken piece, update the module and its fixture
tests, and add a dated line under "Known failure modes" in the board doc.

## Feed boards (`kind: 'feed'`)

A feed board reads an employer ATS's public JSON posting feed over HTTP. It needs
no Chrome and no sign-in, and `scripts/fetch_feeds.js` drives it from
`profile.search.employers`. It is not a valid `pw.js` argument and does not
belong in `search.boards`. `greenhouse.js`, `lever.js` and `ashby.js` are the
worked examples; start from `scripts/boards/_template-feed.js`.

**Required fields:** `kind: 'feed'`, `id` (equal to the file name), `name`,
`hosts` (hostnames `Boards.forUrl` uses to recognize job URLs) and `fetch`. The
registry fills the browser fields with safe defaults. Keep `afterApply: []`,
since the posting is on the employer's own ATS. A module missing a required field
is rejected at load, naming the file and the missing fields.

**`fetch(query)`** takes `{ slug, company, timeoutMs, fetchImpl }` and returns a
promise of cards: at most one request per call and never a retry;
`query.timeoutMs` applied with an `AbortController`; the request made through
`query.fetchImpl` so tests can stub the network; no title or location filtering
(`fetch_feeds.js` does that); and the mapping of raw entries wrapped in
try/catch, rethrowing anything that isn't already a feed error as
`invalid-response`.

**Card shape:** `nativeId` (required), `title`, `company` (copy `query.company`
unchanged, since duplicate detection uses it), `location`, `salary` (`''` when
absent), `url`, `description` (plain text, tags removed, entities decoded),
`workplace` (only from a structured feed value), `workplaceHint` (`remote`, only
when the location text says so), and `ats = { type, url, reqId? }` with `type`
the ATS name in `scripts/lib/ats.js`.

**Error codes** (an `Error` with `code`, `type`, `slug`, `company`, plus `status`
or `retryAfter` where noted; never put headers or `.env` values in the message):
`not-found` (404), `rate-limited` (429), `http-error` (other non-2xx),
`network`, `timeout`, `invalid-response` (not JSON, no posting list, or mapping
failed). The action for each is in `board-employer-feeds.md`.

**Docs.** Add the new type to `board-employer-feeds.md` (slug location, endpoint,
field differences, `ats.type` and its `ats-<id>.md`) instead of writing a
`board-<id>.md`. Add the type to the hard-coded `EMPLOYER_TYPES` list in
`scripts/lib/applicant.js`, or `search.employers` entries of that type are
rejected. Add a README row.

**Testing without the network.** Every feed test replaces `globalThis.fetch`
with a function that throws, so an unstubbed request fails the test, and passes a
stubbed `fetchImpl`. Add a 2–3 job fixture under `test/fixtures/feeds/` and
assert the card fields; assert each error code from a stub (404, 429 with
`Retry-After`, another status, a throwing stub, a stub that never resolves,
invalid JSON, a missing posting list, an entry that makes mapping throw); assert
exactly one request per `fetch` call. `test/boards-greenhouse.test.js` and its
siblings are the examples.

## Screening filter verdicts

A filter (`scripts/filters/<id>.js`, from `_template.js`) has no `buckets`; a
module declaring them is rejected at load. `classify({ job, scannedText,
cardOnly, truncated, options })` returns
`{ verdict: 'clear' | 'flagged' | 'unverified', evidence: [{ quote, rule, field? }] }`.

- `clear`: the full text was scanned and no rule matched. Never return it when
  `cardOnly` or `truncated` is true.
- `flagged`: needs at least one evidence `quote` that is an exact substring of
  `scannedText` (or of `job[field]` when `field` is set). `screen_jobs.js` stores
  an unverifiable `flagged` as `unverified`. Only `flagged` jobs are skipped by
  `--skip`.
- `unverified`: nothing found but the scan was incomplete, or a softer signal
  needs a human look.

The old `{ bucket, signals }` return shape is rejected, not converted.

## Board steering template

Copy everything inside the fence into `.kiro/steering/board-<id>.md`. Keep it
lean and procedural: commands with every argument, stop codes with the action,
and no rationale that changes nothing.

````markdown
---
inclusion: auto
name: Job board - <Name>
description: <Name> sign-in, searching, anti-bot handling, job pages and <Name>'s own apply form. Load whenever a task searches <Name>, opens <Name> job pages, or applies through <Name>.
---
# Job board: <Name>

Module: `scripts/boards/<id>.js` (id `<id>`). Job ids are `<id>:<native id>`, and
the job URL is `<pattern>`.

## Account and sign-in
- How the applicant signs in (Google, email code, password); the applicant
  always does it themselves. The credential variables, if any, and that the
  `.env` is never opened.
- What `pw.js session <id>` reports when signed out.
- The profile or resume on the board that its own apply form pulls from.

## Searching
- What `pw.js search <id>` opens, which filters matter, how many pages are worth
  reading, and the query and location quirks.

## Anti-bot and pacing
- What the wall looks like, what clears it, and the `pageDelayMs` that works.
  (The wall rule itself is in `job-hunting.md`; don't restate it.)

## Job pages
- Where the street address appears, if ever. Expired-listing wording. Anything
  misleading (e.g. commute labels that are driving times).

## Apply: <Name>'s own form
- Steps, quirks, and the success signal (URL or text).
- `--ats-type <id>` for `applying:reached-ats`, `--method <id>-apply` when
  recording `applied`.
- "Apply on company site" leaves the board: `jobs.js set <jobId>
  applying:reached-ats --ats-url "<url>"` names the `ats-<id>.md` to read.

## After applying (only if the module declares `afterApply`)
- One subsection per follow-up id: what to do, how to confirm it worked, and the
  `jobs.js followup <jobId> <id> done` call.

## Known failure modes
- YYYY-MM-DD: what broke, and the fix.
````
