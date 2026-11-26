---
inclusion: auto
name: Adding a job board
description: The pattern for supporting a new job board (LinkedIn, ZipRecruiter, Glassdoor, a state job bank, etc.) or fixing a broken one - the board module interface in scripts/boards/, the board steering doc and its template, and how to test both. Load when asked to add, support, or repair a job board integration.
---
# Adding a job board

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
- **Employer ATS knowledge** (Workday, iCIMS…) stays in `ats-playbooks.md`, even
  when the new board links to it.
- **Generic procedure** stays in `job-search.md` and `job-application.md`. If a
  board needs a step they lack, add a short "see the board doc" hook to the
  generic doc. Don't copy the procedure into the board doc.
- **Boards with a public API** instead of web pages are a different shape. Design
  that variant when the first one comes up (for example a `searchApi()` node
  function plus a small script), and keep the same job-id scheme.

## Steps

1. **Check the terms.** Read the board's terms of use. If they forbid automated
   access outright, tell the user before building anything. Either way, keep a
   person in the loop and pace conservatively.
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
       paste JavaScript.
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
     address". Some boards never show addresses; say so in the board doc.
   - `verify_shortlist.js <jobId>` gives a sensible apply type.
   - Afterwards, set test jobs the applicant shouldn't see to
     `skipped --note "board test"`.
6. **Write `.kiro/steering/board-<id>.md`** from the template below. Write down
   what you observed, dated, not guesses.
7. **Register it.** Add the README row. Add `<id>` to `search.boards` in each
   profile that should use it.
8. **Commit** the module, the board doc and the README only. Never applicant data.

**Fixing a broken board** (`scraped: 0` on a page full of jobs, sign-in check
wrong, new wall wording): repeat steps 2 and 5 for the broken piece, update the
module, and add a dated line under "Known failure modes" in the board doc.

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
- "Apply on company site" leaves the board: use `ats-playbooks.md`.

## After applying (only if the module declares `afterApply`)
- One subsection per follow-up id: what to do, how to confirm it worked, and
  the `jobs.js followup <jobId> <id> done` call.

## Known failure modes
- YYYY-MM-DD: what broke, and the fix.
````
