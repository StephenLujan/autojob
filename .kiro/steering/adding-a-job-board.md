---
inclusion: auto
name: Adding a job board
description: How to add or repair a job board: the board module, its steering doc and their tests. Load when asked to add, support, or repair a job board integration.
---
# Adding a job board

**Feature freeze.** No new screening filters, feed boards or address modes
until a cheap model passes the practice trials (`practice/README.md`). Each one
adds rules every session must carry. Repairing a board is not affected. If
asked for a frozen feature, say so and ask the maintainer first.

A board is two files plus a README row. No other script or doc names a specific
board, so everything picks up a new board automatically.

| File | Contents |
|---|---|
| `scripts/boards/<id>.js` | Board module: search URL, job URL, result-card parser, sign-in check, anti-bot and expired-listing text, pacing, apply-type detection. Start from `scripts/boards/_template.js`. |
| `.kiro/steering/board-<id>.md` | What an agent needs to know to use the board. Template below. |
| `README.md`, "Job boards" table | One row. |

`scripts/boards/indeed.js` and `board-indeed.md` are the worked example.

**Choosing `<id>`:** lowercase letters, digits and hyphens, short and stable,
e.g. `linkedin`, `ziprecruiter`, `md-workforce`. Job ids are `<id>:<native id>`,
so never rename a board once jobs from it are tracked.

## What goes where

- **Board module (code).** Mechanical, repeatable things only: building URLs,
  parsing result cards, recognizing walls and expired listings. Keep it to data
  and small functions. No decision logic; Kiro decides.
- **Board doc (steering).** Judgment and procedure: how sign-in works, what the
  anti-bot wall looks like and what clears it, search tips, the board's own apply
  form, known failure modes.
- **Employer ATS knowledge** (Workday, iCIMS…) stays in the `ats-<id>.md` files
  (one per ATS, picked from the URL by `scripts/lib/ats.js`), even when the new
  board links to it.
- **Generic procedure** stays in `job-search.md` and `job-application.md`. If a
  board needs a step they lack, add a short "see the board doc" hook to the
  generic doc. Don't copy the procedure into the board doc.
- **Boards with a public API** instead of web pages are the feed kind. See
  "Feed boards" below.

## Steps

1. **Check the terms.** Read the board's terms of use. If they forbid automated
   access outright, tell the user before building anything. Either way, keep a
   person in the loop and pace conservatively. The module's `terms` record
   (`{ url, reviewed, permitted }`) is filled in by the person who read the
   terms: the terms URL, the date they read it (`YYYY-MM-DD`), and in a few
   words what automated use the terms permit. Leave it `null` until then; never
   fill `reviewed` or `permitted` yourself. While `reviewed` is `null`,
   `applicant.js show` and `start.js` list the board under `notes`.
2. **Explore the board** in the applicant's Chrome. Run `launch_chrome.js`, have
   the user sign in by hand, then use `pw.js goto`, `read`, `scan` and
   `probe "<visible text>"`. Find:
   - a page that only works when signed in (`accountUrl`), and where it
     redirects when signed out (`signedOutUrl`);
   - the results URL format: query, location, radius, sort by newest;
   - a stable job URL, and the board's native job id in it;
   - the result-card markup. `probe "<a job title on the page>"` shows the tags,
     ids and `data-` attributes;
   - the next-page control;
   - the wording of the anti-bot wall and of an expired/closed listing;
   - how a job page tells the board's own apply form apart from "apply on
     company site".
3. **Write the module.** Copy `scripts/boards/_template.js` to
   `scripts/boards/<id>.js` and fill it in.
   - In-page functions (`extractCards`, `applyType`) run inside the browser.
     They must be self-contained.
   - `extractCards` must return `nativeId`.
   - Store a clean, stable `url` with tracking parameters stripped.
   - Start `pageDelayMs` conservative (4–8 s or more). Raise it if walls appear.
   - Optional parts, documented in `_template.js`:
     - `searchFormUrl` instead of `searchUrl`, when results can't be opened by URL
       (session guards, POST-only search). The board doc then explains how to
       fill the form.
     - `loginUrl`, plus an in-page `signedIn()` check, when the URL alone can't
       tell whether you're signed in.
     - `actions` are named in-page helpers for board-specific tricks, run with
       `pw.js boardAction <id> <name>`. Use these instead of asking agents to
       paste JavaScript. A fixed sequence (sign-in, a search form, a record
       form) can be declared as data instead: `{ args, steps: [...] }`, with the
       step types in `scripts/lib/boardsteps.js` (`mwejobs.js` has examples).
       `searchAction: '<name>'` makes `pw.js search <id>` run one. Mark a new
       sequence "not yet run on the live site" in the board doc until it has.
     - `showsIdentity: true` when the signed-in account page shows the
       applicant's name or email; `pw.js session` then reports `identity` and
       `start.js` stops on the wrong account.
     - `healthCheck` (write one): an in-page function that checks, on the
       signed-in account page, the elements the module relies on and returns
       `{ ok, missing: [selectors] }`. `pw.js session` reports it as `layout`;
       `start.js` stops with `layout-changed` (exit 4) when `ok` is false.
       Pick stable ids or `data-testid`s from a captured page.
     - `noResultsText` (write one): the page text of a search with no matching
       jobs. When `pw.js extractJobs` finds no cards, no wall and no
       `noResultsText` match, it stops with `layout-changed` (exit 4).
     - Guard fields: `dailyPageBudget` (default 150 page loads a day) and
       `wallCooldownMs`/`wallCooldownMaxMs` (default a 15-minute pause after a
       wall, doubling up to 4 hours). `batchStopAfterWalls` (default none;
       Indeed 2): from that many walls in a day, `resolve_addresses.js` and
       `verify_shortlist.js` load no more of the board's pages until midnight.
       For a board with its own login, write
       `loginFailedText`, the page text after a failed sign-in; it turns on the
       24-hour login guard.
     - Submit fields, for a board with its own apply form: `submitSelectors`
       (its final-Submit controls, which every click action refuses), and `successText` or
       `successUrl` (how `pw.js submit` recognizes the confirmation page).
     - `afterApply` lists follow-ups every job from this board needs once
       applied (e.g. recording the application on the board). The board doc's
       "After applying" section explains each one.
     - `nativeIdFromUrl(url)` (node function, returns the board-native id or
       `null`) lets `pw.js read` save the page text of a tracked job
       automatically. The auto-save only works for boards that provide it:
       Indeed does, MWEJobs does not. Without it nothing is saved, and text
       comes from `jobs.js text <jobId> --file <path>`.
     - Extra card fields: `cardText` (for screening filters), `workplaceHint`,
       `source`, `postedAge`, `matchScore`.
   - Credentials for a board's own login go in the applicant `.env` as
     `<BOARD>_USERNAME` / `<BOARD>_PASSWORD`, typed with `pw.js fillSecret`.
4. **Check it loads:**
   `node -e "console.log(require('./scripts/lib/boards').get('<id>'))"`. The
   registry rejects a module whose `id` doesn't match its file name, or that
   lacks a required field.
5. **Test on the live board.** These steps only read; nothing is submitted.
   - `pw.js session <id>` reports `signedIn: true`.
   - `pw.js search <id> "<title>" "<location>"` shows results with `blocked: false`.
   - `pw.js extractJobs`: `scraped` should equal the number of cards on screen.
     Spot-check 3 jobs with `jobs.js show <id>:<native id>` (title, company,
     location, and the url opens that job).
   - `pw.js nextPage` reports `changed: true`, and `extractJobs` then adds new jobs.
   - `resolve_addresses.js <jobId> <jobId>` finds addresses, or reports "no street
     address". Some boards never show addresses; say so in the board doc. It
     also saves each page's text and apply type (`jobs.js show <jobId>` has
     `postingText` and `applyType`). A board whose `jobUrl` returns `null`
     (MWEJobs) is skipped.
   - `verify_shortlist.js <jobId>` gives a sensible apply type.
   - Afterwards, set test jobs the applicant shouldn't see to
     `skipped --note "board test"`.
   - **Capture fixtures** for the parser tests, one page at a time, while that
     page is open: `pw.js saveFixture <board>-results --board <id>` on a results
     page (also saves the parsed cards), and `pw.js saveFixture <name>` on the
     signed-in account page and a job page. It removes scripts, styles and form
     values, replaces the applicant's name, email, phone, street and
     `*_USERNAME`/`*_USER`/`*_EMAIL` values with placeholders, and writes
     `<name>.html`, `.meta.json` (and `.cards.json`) to
     `applicants/<applicant>/fixtures-staging/` only. It prints counts, never values;
     every `residual` count must be 0. **A person reviews a staged fixture for
     personal data before copying it to `test/fixtures/boards/` and committing it**
     (e.g. an application history or a saved-jobs list can still name employers
     the applicant applied to). Never copy one yourself.
   - Add parser tests for the fixtures to `test/browser/board-parsers.test.js`:
     card fields equal to the `.cards.json`, `healthCheck` passing on the account
     page, `blockedText`/`expiredText`/`noResultsText` matching only their pages.
     For pages nobody captured (walls, an expired job, no results) write a small
     synthetic page that starts with
     `<!-- synthetic, not captured: <what it imitates and from which source> -->`.
6. **Write `.kiro/steering/board-<id>.md`** from the template below. Write down
   what you observed, dated, not guesses.
7. **Register it.** Add the README row. Add `<id>` to `search.boards` in each
   profile that should use it.
8. **Commit** the module, the board doc, the README and the tests, plus the
   fixtures a person reviewed. Never other applicant data.

**Fixing a broken board** (stop `layout-changed`, exit 4, from `start.js`,
`pw.js extractJobs` or a board action; a sign-in check that's wrong; new wall
wording): this is developer work. An agent that hits `layout-changed` during a
search or an application reports it and stops; it never improvises selectors.
Repeat steps 2 and 5 for the broken piece, update the module and its fixture
tests (`test/browser/board-parsers.test.js`), and add a dated line under
"Known failure modes" in the board doc.

## Feed boards (`kind: 'feed'`)

A feed board reads an employer ATS's public JSON posting feed over HTTP. It
needs no Chrome and no sign-in, and it is driven by `scripts/fetch_feeds.js`
from `profile.search.employers`. It is not a valid argument to `pw.js`
(`Boards.getBrowser(id)` throws for it) and does not belong in `search.boards`.
`greenhouse.js`, `lever.js` and `ashby.js` are the worked examples. Start from
`scripts/boards/_template-feed.js`; the registry skips it because its name starts
with `_`.

**Required fields:** `kind: 'feed'`, `id` (equal to the file name), `name`,
`hosts` (hostnames used by `Boards.forUrl` to recognize job URLs) and `fetch`.
The registry fills the browser fields with safe defaults (`accountUrl`,
`searchUrl`, `searchFormUrl`, `extractCards` as `null`; `jobUrl` returns `''`).
Keep `afterApply: []`, since the posting is on the employer's own ATS. A module
with no `kind` is a browser board; a module missing a required field is rejected
at load with the file name and the missing fields.

**`fetch(query)` contract.** `query` is
`{ slug, company, timeoutMs, fetchImpl }`. It returns a promise of Feed_Cards
and rejects with a feed error.
- Send at most one request per call. Never retry.
- Apply `query.timeoutMs` with an `AbortController`. The 20000 ms default lives
  in `fetch_feeds.js`.
- Make the request through `query.fetchImpl` (default `globalThis.fetch`) so
  tests can stub the network.
- Do no title or location filtering. `fetch_feeds.js` does that.
- Wrap the step that maps raw entries to cards in try/catch. Anything thrown
  that is not already a feed error must be rethrown as `invalid-response`.

**Feed_Card shape:** `nativeId` (required, the feed's own id), `title`,
`company` (copy `query.company` unchanged, since duplicate detection uses it),
`location`, `salary` (`''` when absent), `url`, `description` (plain text, tags
removed, entities decoded), `workplace` (`remote`, `hybrid` or `onsite`, only
when the feed gives a structured value), `workplaceHint` (`remote`, only when
just the location text says so), and `ats = { type, url, reqId? }` where `type`
is the ATS name in `scripts/lib/ats.js` (`Greenhouse`, `Lever`, `Ashby`) and `reqId` is set only when the feed
provides one. The fetcher stores `description` as posting text (source `feed`)
and never in `jobs.json`.

**Feed error codes** (an `Error` with `code`, `type`, `slug`, `company`, plus
`status` or `retryAfter` where noted; never put headers or `.env` values in the
message): `not-found` (404), `rate-limited` (429, `retryAfter` from
`Retry-After`), `http-error` (other non-2xx, with `status`), `network`,
`timeout`, `invalid-response` (not JSON, no posting list, or mapping failed).
The action for each is in `board-employer-feeds.md`.

**Docs.** One shared steering doc may cover several feed modules, as
`board-employer-feeds.md` does for the three ATSs. Add the new type to it (slug
location, endpoint, field differences, `ats.type` and its `ats-<id>.md` file) instead
of writing a `board-<id>.md`. A feed board with its own quirks can have its own
doc. Add the type to the hard-coded `EMPLOYER_TYPES` list in
`scripts/lib/applicant.js`, or `search.employers` entries of that type are
rejected. Add a README row.

**Testing without the network.** Every feed test replaces `globalThis.fetch`
with a function that throws, so an unstubbed request fails the test, and passes
a stubbed `fetchImpl` to `fetch` or to `runFeeds(ctx, { fetchImpl })`.
- Add a 2 to 3 job fixture under `test/fixtures/feeds/` and assert the card
  fields (`nativeId`, plain-text `description`, `workplace`/`workplaceHint`,
  `ats`).
- Assert each feed error code from a stub: 404, 429 with `Retry-After`, another
  status, a throwing stub (`network`), a stub that never resolves with a short
  `timeoutMs` (`timeout`), invalid JSON, a missing posting list, and a raw entry
  that makes mapping throw (`invalid-response`).
- Assert exactly one request per `fetch` call.
- Existing examples: `test/boards-greenhouse.test.js`, `boards-lever.test.js`,
  `boards-ashby.test.js`. Run `npm test`.

## Screening filter verdicts

A filter (`scripts/filters/<id>.js`, from `_template.js`) has no `buckets`; a
module that declares them is rejected at load. `classify({ job, scannedText,
cardOnly, truncated, options })` returns a Verdict:
`{ verdict: 'clear' | 'flagged' | 'unverified', evidence: [{ quote, rule, field? }] }`.

- `clear`: the full text was scanned and no rule matched. Never return it when
  `cardOnly` or `truncated` is true.
- `flagged`: needs at least one evidence `quote` that is an exact substring of
  `scannedText` (or of `job[field]` when `field` is set). `screen_jobs.js`
  stores an unverifiable `flagged` as `unverified`. Only `flagged` jobs are
  skipped by `--skip`.
- `unverified`: nothing found but the scan was incomplete, or a softer signal
  needs a human look.

The old `{ bucket, signals }` return shape is rejected, not converted.

## Board steering template

Copy everything inside the fence into `.kiro/steering/board-<id>.md`:

````markdown
---
inclusion: auto
name: Job board - <Name>
description: <Name>-specific sign-in, searching, anti-bot handling, job-page navigation, and <Name>'s own apply form. Load whenever a task searches <Name>, opens <Name> job pages, or applies through <Name>.
---
# Job board: <Name>

Module: `scripts/boards/<id>.js` (id `<id>`). Job ids are `<id>:<native id>`, and
the job URL is `<pattern>`.

## Account and sign-in
- How the applicant signs in (Google, email code, password). The applicant always
  does it by hand.
- What `pw.js session <id>` sees when signed out.
- The profile or resume on the board that its own apply form pulls from.

## Searching
- What `pw.js search <id>` opens; which filters matter; how many pages are worth reading.
- Quirks: query syntax, location handling, sponsored or duplicate listings.

## Anti-bot and pacing
- What the wall looks like, what clears it, and the `pageDelayMs` that works.

## Job pages
- Where the street address appears, if ever. Expired-listing wording. Anything
  misleading (e.g. commute labels that are driving times).

## Apply: <Name>'s own form
- Steps, quirks, and the success signal (URL or text).
- Use `--ats-type <id>` for `applying:reached-ats`, and `--method <id>-apply` when
  recording `applied`.
- "Apply on company site" leaves the board: `jobs.js set <jobId> applying:reached-ats
  --ats-url "<url>"` names the `ats-<id>.md` file to read.

## After applying (only if the module declares `afterApply`)
- One subsection per follow-up id: what to do, how to confirm it worked, and
  the `jobs.js followup <jobId> <id> done` call.

## Known failure modes
- YYYY-MM-DD: what broke, and the fix.
````
