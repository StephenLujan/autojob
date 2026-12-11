---
inclusion: auto
name: Job search and shortlisting (all boards, address lookup, commute filter)
description: TASK 1: search the boards, screen, resolve addresses, check commutes and write the dated shortlist. Load when searching for jobs, checking commutes, or writing a shortlist.
---
# TASK 1: build a fresh dated shortlist

**Goal:** find as many jobs as truly qualify for the active applicant across
their job boards (`profile.search.boards`), and write
`applicants/<id>/jobs/shortlist-YYYY-MM-DD.md`.

**Interaction:** speak up only at the start, and only if sign-in is needed. Then
run to completion and present the finished shortlist. Interrupt only for a
blocker such as a persistent anti-bot wall. This task applies to nothing.

## Steps

**The batch steps in one command.** `node scripts/run_search.js` runs these
steps one after another: `fetch_feeds.js` (step 0), `screen_jobs.js --skip` on
the card text (step 2), `resolve_addresses.js` (step 3), `screen_jobs.js` on the
full text without `--skip` (step 4, step name `rescreen`) and `check_commute.js`
in its default scope (step 5). It skips what the profile doesn't use (no
`search.employers`, no `search.filters`; the commute step also when
`commute.mode` is `OFF` or there is no Maps key).
Run it in parts, so triage comes before any job page loads and the best jobs
are visited first:
- after the board searches of step 1: `--steps feeds,screen`;
- then triage and rank (step 2);
- then visit in ranked batches (step 3):
  `node scripts/resolve_addresses.js <jobId> … --limit <N>` with the ids best
  first, then `--steps rescreen,commute`, then step 6. Repeat until
  `search.shortlistTarget` keepers are confirmed.
- Only when one batch would cover every job left, `--steps
  addresses,rescreen,commute` does the same visit in tracker order.

A wall, a page budget or a busy browser stops it (exit 3) with the step and its
`personMustDo`; tell the user, and later run the remaining steps with
`--steps`, e.g. `--steps rescreen,commute`. It never judges misfits or flagged
quotes: the `jobs.js list --status new` review in step 2 and the quote check in
step 4 stay yours.

0. **Employer feeds (optional discovery step).** If `profile.search.employers`
   is set, run `node scripts/fetch_feeds.js` before or alongside the board
   searches (read `board-employer-feeds.md` first). It needs no Chrome, and feed
   boards are never searched with `pw.js`. It merges matching postings into
   `jobs.json` as `new`, and saves their text. Then continue with step 2
   (`screen_jobs.js`). Run it alone, never while another script is writing `jobs.json`.
   For a feed job without a street address, `check_commute.js` gives a
   provisional city-level estimate or, under `commute.requireStreetAddress`, an
   exclusion; both set `needsAddress`. Supply the address as in step 6 (the web
   lookup):
   `node scripts/check_commute.js --set-address <jobId> "<full street address>"`.
1. **Search each board.** Before searching a board, read its
   `board-<board>.md`; it covers sign-in, walls and paging there. Always search
   from the applicant's logged-in Chrome with `pw.js`, never from a separate
   logged-out browser. For each board, and each title × location in
   `profile.search`:
   - `node scripts/pw.js search <board> "<title>" "<location>"` opens a results
     page. The board module builds the URL, and the radius comes from the
     profile. If it reports `form: true`, the board can't open results by URL:
     fill and submit the form as its board doc says.
   - **Stops end the board's search for now.** Stop `wall` (`blocked: true`)
     means an anti-bot or time-out page: the board is paused until the time it
     names, and a person clears the check in the Chrome window. Stop `budget`
     means the board's daily page budget (`policies.dailyPageBudget`) is used
     up until midnight. Tell the user, carry on with other boards, and never
     retry before the time given. `pagesLeftToday` in an output means 20% or
     less of the budget is left: spend it on the best searches.
   - `node scripts/pw.js extractJobs` merges new jobs into `jobs.json` with
     status `new`. Ids look like `<board>:<id>`, and jobs already tracked are
     left alone. `possibleDuplicateOf` on a new job means the same title +
     company + city is already tracked, from another board or a repost.
   - `node scripts/pw.js nextPage`, then `extractJobs` again. Read 2–3 pages per
     search unless the board doc says otherwise.
   - **No cards on the page.** `extractJobs` returns `noResults: true` when the
     board says the search found nothing: go on to the next search. Stop
     `layout-changed` (exit 4) means the page no longer matches the board's
     module: stop searching that board and tell the user that a developer must
     update `scripts/boards/<board>.js` ("Fixing a broken board" in
     `adding-a-job-board.md`). Never copy jobs by hand or improvise selectors.
   - Widen the pool with adjacent titles from the applicant's history, and
     searches by employer name (former employers and similar ones).
2. **Screen and triage.**
   - If `profile.search.filters` lists any filters, run
     `node scripts/screen_jobs.js --skip` and read its output; you don't need
     the filter docs. For each filter it prints how many jobs were `flagged`,
     `unverified` and `clear`, one hint per verdict saying what to do, and each
     flagged job with its quoted evidence. Before postings are read, filters
     see only the card text, so `unverified` is the best they can say. `--skip`
     marks jobs flagged on the card text (or a feed's text) as skips. Step 4
     runs the filters again on the full posting text, without `--skip`. A job
     flagged on saved page text (visited before step 4 could run, e.g. after a
     wall) stays `new` even with `--skip`: the output names it, and you check
     its quote as in step 4.
   - Then run `node scripts/jobs.js list --status new` and mark obvious misfits
     skipped with a reason, e.g.
     `node scripts/jobs.js set <jobId> skipped --note "needs CDL"`. Misfits include:
     - a different field;
     - a license or certification they lack;
     - a level well above theirs;
     - anything in `search.avoid`;
     - a workplace type not in `search.workplace`, or an employment type not in
       `search.employment`;
     - mobile roles for someone without a car.

   Each job skipped here saves a slow job-page load in step 3.

   Rank what is left by card fit, best first: title, level, company, pay and
   location against the profile. Put defense-corridor jobs (Annapolis Junction,
   Fort Meade, Linthicum, Elkridge, Hanover, Columbia, Laurel and nearby) last.
   Most of them need a clearance, and step 4 usually drops them once their text
   is read.
3. **Visit each job page once, in ranked batches:**
   `node scripts/resolve_addresses.js <jobId> … --limit <N>` (below). It loads
   each job's page once, saves the full text
   (`applicants/<id>/jobs/text/<safeJobId>.txt`), records the apply type
   (`applyType`: `board-apply`, `company-site`, or `unclear`/`none` when the
   page shows no clear apply control) and reads the street address.
   Later steps work from the saved text, so no TASK 1 step loads the page again.
   A job whose text is already saved is not loaded; its address comes from the
   file. Remote jobs are visited too, because their text is needed; the commute
   step skips them. `--board <id>` limits it to one board. Each board sets its
   own pace, so this can be slow on purpose. Every page counts against the
   board's daily budget.
   - **Visit in batches, best first.**
     `node scripts/resolve_addresses.js <jobId> <jobId> … --limit <N>` visits
     the given jobs in that order, at most N pages. Then do steps 4–6 for that
     batch (`node scripts/run_search.js --steps rescreen,commute`, then step 6).
     Visit the next batch until `search.shortlistTarget` keepers are confirmed,
     or all of them when no target is set. `run_search.js --steps addresses,…`
     visits in tracker order with no limit; use it only when one batch would
     cover every job left.
   - A job whose link opens a different job (a redirect) gets nothing saved,
     records `redirectedTo`, and is not visited again unless you name its id
     (reported as `skippedRedirected`). Its link opens the other job, so the
     original listing is probably gone: set it `expired` (or
     `skipped --note "<why>"`) unless a person says otherwise. Never annotate
     it from the page its link opens; that page is the other job.
   - **MWEJobs jobs are not visited** (reported as `skippedNoJobUrl`). Their
     stored job links stop working, and their pages never show a street
     address. Read an MWEJobs job from its result card, one job at a time
     (`board-mwejobs.md`).
   - At a wall, or when a board is paused or out of budget, the script stops
     that board, reports the jobs left for a later run, and exits with code 3.
     Re-run after the time the message gives; only those jobs are retried. A wall
     with no visible check in Chrome is common (the check cleared itself). Still
     wait until the end time.
   - After a board's second wall of a day (Indeed), batch visits to it stop
     until midnight, and the stop says so. Tell the user and continue the next
     day.
   - Errors (a page that failed to load) are counted apart from "no street
     address", and are tried again on the next run. Jobs reported as "no street
     address on page" never benefit from a re-run; step 6 covers the keepers
     among those jobs.
   - This step runs with `commute.mode` `OFF` too, because steps 4 and 6 read
     the text it saves.
4. **Re-screen on the full text** (only with `search.filters`):
   `node scripts/screen_jobs.js`, without `--skip` (`run_search.js` step
   `rescreen`). Filters read the saved text and replace their card-only
   verdicts. Flagged jobs stay `new`; `run_search.js` lists them under
   `steps[].flagged` with the filter and the quote. For each one, open its saved
   text and check that the quote means what the filter says. On a full page,
   words like "day one" or "upon hire" can come from benefits text. Skip it only
   when the quote holds:
   `node scripts/jobs.js set <jobId> skipped --note "<filter>: <quote>"`.
   Unverified clearance jobs get their clearance line read in step 6.
5. **Commute check:** `node scripts/check_commute.js` (skip this step when
   `commute.mode` is `OFF`). The default scope routes jobs not yet checked, and
   re-routes a job whose stored route went to a city or ZIP point once it has a
   street address. `--all` re-checks every open job (e.g. after changing the
   commute rule). To see the cost first, add `--dry-run`: it prints how many
   Routes requests the run would make, how many come from the route cache, and
   the billing tier, without any request.
6. **Verify from the saved posting text, then assemble.** For each candidate,
   read its saved text with your file tool:
   `applicants/<id>/jobs/text/<safeJobId>.txt`, where the `:` of the job id is
   written `%3A` (e.g. `indeed%3Aaf13f7e6d80abf03.txt`). The file holds the
   whole page. Only a job without saved text (an MWEJobs job, or a visit that
   failed) needs `pw.js goto <url>`, then `read`.
   Summary lines and card icons are often wrong: a "remote" summary can hide a
   hybrid or contract role. Confirm:
   - **workplace:** remote, hybrid or onsite;
   - **employment:** permanent, contract, etc.;
   - **clearance**, if the `clearance` filter is on: read the posting's
     clearance line and decide with the ladder below;
   - **degree:** drop a job ONLY if it hard-requires a degree above
     `highestEducation` ("Bachelor's required"). Keep "degree OR equivalent
     experience", "preferred", or no mention. When unsure, keep it and say so in
     the fit note;
   - **hard requirements:** licenses, certifications, years required, age 21,
     needing a car. Compare years required against the applicant's
     `skills.paid` years (and `workHistory` dates) for that skill.

   **Clearance ladder** (for applicants without an active clearance):

   | The posting says | Decision | annotate |
   |---|---|---|
   | Nothing about clearance | ✅ fine | `none` |
   | "Must obtain / able to obtain", nothing required on day one | 🟡 eligible but low odds (the employer must sponsor it). Shortlist and rank lower. | `must-obtain` |
   | Public Trust "must be able to obtain" | 🟡 same as above; usually easier than Secret | `must-obtain` |
   | Active Secret / Top Secret / TS/SCI / polygraph required on day one, or "at time of hire" | ❌ skip | `active-required` |
   | Active clearance "preferred" | ✅/🟡 not required; note it in the fit note | `none` or `must-obtain` |
   | Source is ClearanceJobs.com | strongly, not absolutely, suggests active. Read the line before deciding. | per the line |

   Record it with `jobs.js annotate <jobId> --clearance none|must-obtain|active-required`.
   Around Fort Meade, NSA and BWI most software results need a clearance, so
   expect most of them to be screened out.

   **Saved text.** Step 3 saves the text of every job it visits. `pw.js read`
   on a tracked job's page also saves it, on a board whose module provides
   `nativeIdFromUrl` (Indeed does; MWEJobs does not). Otherwise save it
   yourself: `node scripts/jobs.js text <jobId> --file <path>` (or pipe the
   text on stdin). Text lives in `applicants/<id>/jobs/text/<safeJobId>.txt`,
   and text over 200000 characters is truncated to that cap. If you saved new
   text in this step, run `node scripts/screen_jobs.js` again and check its
   flagged quotes as in step 4.

   Record what you read with `jobs.js annotate <jobId> --workplace … --employment
   … [--clearance …] [--degree …] [--match …] --fit "<one line>"`. If the posting
   links to the employer's application site, add `--ats-type`, `--ats-url` and
   `--req-id` too. That saves the apply session its hardest step. Base every
   field on what you actually read; never guess to make an entry look complete.
   In the `--fit` note, cite only `skills.paid` entries as experience. If you
   mention a `skills.other` entry, label it non-paid (for example "non-paid:
   home lab Linux").

   **Look up named fixed sites by hand**, only now, and only for onsite or
   hybrid keepers (jobs that passed the checks above) that still have no street
   address. For a specific hotel, hospital, restaurant, store or facility with
   no address on its listing, find the real street address on the web (company
   site, hotel or hospital pages, MapQuest, state license lists). Then run
   `node scripts/check_commute.js --set-address <jobId> "<full street address>"`.
   Do this for every zip-centroid job you would otherwise shortlist, especially
   near the time limit.

   Keep only open jobs that meet all of these:
   - `workplace` is in `search.workplace` and `employment` is in `search.employment`;
   - remote: no commute check needed. Otherwise `commute.reachable === true`
     AND `commute.precision === 'street'` (any job when mode is `OFF`). With
     per-workplace limits, annotate the workplace first, because `reachable`
     depends on it;
   - fit the applicant (`profile.js`, `notes.md`, `search.avoid`);
   - have no hard requirement the applicant lacks.
   - **One posting, one application.** When two jobs share title, company and
     city, open both. If they are the same job at the same site, keep the one
     with the easier apply path and set the other to
     `skipped --note "duplicate of <jobId>"`. Chains post separate openings per
     store, so different street addresses are different jobs.
   - **Prefer the easier apply path.** Employer application systems, easiest
     first: Greenhouse, Phenom, Pinpoint, Eightfold (warm), SmartRecruiters,
     Talemetry, Lever, Paylocity, iCIMS, Workday. The visit in step 3 recorded
     `applyType` (`jobs.js show <jobId>`): `board-apply` is the board's own
     form, `company-site` the employer's site.

   Rank by fit. Record every dropped job with its reason (minutes over,
   transfer, zip-centroid unverified, requirement missing, duplicate) so
   decisions stay traceable. If `search.shortlistTarget` is set, stop searching
   and verifying once that many keepers are confirmed.
7. **Mark the shortlist:** `node scripts/jobs.js shortlist <id1> <id2> ...`, best
   first. It warns under `possibleDuplicates` about a job that matches one
   already in play; resolve those as in step 6.
8. **Only for shortlisted jobs whose page was last read more than 3 days ago:**
   `node scripts/verify_shortlist.js <jobId> …` re-checks them for expired
   listings and the apply type. `jobs.js shortlist` names those jobs in its
   `next` hint when there are any. The age counts from the last read of the
   page (its saved text, or an earlier `verify_shortlist.js`), not from the
   shortlist date. A job whose page step 3 read in the last 3 days doesn't
   need it, because that visit recorded both. It skips MWEJobs jobs (their
   links don't last).
9. **Write the shortlist file:**
   `node scripts/jobs.js shortlist-file --summary "<what this run searched (boards, titles, areas), listings found, addresses resolved>"`,
   then present it. It writes `jobs/shortlist-<today>.md` from the tracker (see
   "Shortlist file" below). `--date YYYY-MM-DD` picks another day's shortlist.
   It refuses to overwrite an existing file; add `--replace` to rewrite it from
   the tracker (hand edits in it are lost).

## Commute rules

The applicant's rule lives in `profile.commute`: mode, `arriveBy`, `maxMinutes`,
`maxMiles`, and `maxTransfers` (transit only). `check_commute.js` enforces it
with the Google Routes API.

- **Arrive-by timing.** With `arriveBy` set (e.g. `'09:00'`), each trip is judged
  as a real commute on a typical weekday (the next Tue–Thu, avoiding holiday
  weeks). Transit routes must arrive by that time. Driving is traffic-aware,
  leaving at the arrival time minus the most lenient limit (8:00 for a 9:00
  arrival with a 60-minute limit). Without `arriveBy`, trips are "leave now",
  and driving uses free-flow times.
- **Limits per workplace type.** `maxMinutes` can be `{ onsite: 40, hybrid: 60 }`.
  Until the posting confirms the type, `reachable` uses the most lenient limit
  (the `basis` field says so, and `jobs.js list` marks it `(?)`).
  `reachableFor` shows the verdict for each type.
  `jobs.js annotate --workplace onsite|hybrid` re-judges the stored trip
  against that type's limit, with no new API call.

- **Street address or it doesn't count.** A `zip-centroid` verdict routes to the
  middle of a ZIP code and is PROVISIONAL. Never shortlist on it. Real cases that
  flipped once routed to the street address: 28 → 58 min, 39 → 54, 28 → 75, and
  22 → 65 (an airport terminal). Trust the street-address result over intuition
  and over "looks close on a map".
- **`commute.requireStreetAddress`.** When `true`, `check_commute.js` makes no
  routing request for any job (every board) without a street address. It stores
  a rejection marked `needsAddress` (badge `no street address`), counted
  separately in the summary. The default is `false`. A later `resolvedAddress`
  (from `resolve_addresses.js` or a feed description) brings the job back into the
  next default run, and `--set-address` replaces the rejection.
- **Ignore job-board commute labels for non-drivers.** They are usually driving
  times. One job labeled "20 min" took 65 min by transit.
- **Red flags for non-drivers:** mobile or multi-site roles ("willingness to
  travel", "various facilities", residential cleaning, event staff at changing
  venues) have no fixed site and usually need a car, so disqualify them. At
  airports, the ZIP centroid sits far from the terminal, and the job also needs a
  security badge; street-verify the terminal or drop the job.
- **Changing the rule:** edit `profile.commute`, note the decision and date in
  `notes.md`, then run `check_commute.js --all` (one Routes request per job,
  except routes in the cache).
- **Route cache.** A route measured in the last 30 days for the same mode,
  origin, destination, `arriveBy`, time zone and routing preference is reused
  (`jobs/route-cache.json`), so a weekly re-run costs little. Changing only
  `maxMinutes`, `maxMiles` or `maxTransfers` re-judges cached routes without a
  request (a DRIVE trip with `arriveBy` is re-routed, because its departure time
  depends on the limit). `--refresh` ignores the cache, e.g. after a transit
  timetable change. The summary counts requests and cache hits. `--test` is
  never cached.
- **Drivers:** set mode `DRIVE`. Transfers don't apply. Set `arriveBy` to get
  rush-hour traffic; without it, times are free-flow and run short at rush hour.
- `node scripts/check_commute.js --test "<address>"` routes one address without
  touching any data. Use it for what-if checks.
- `commute.maxMiles` limits route distance (driving miles run a little longer
  than straight-line miles); `maxMinutes: null` means no time limit.
- Remote jobs have no commute. A job counts as remote once
  `jobs.js annotate --workplace remote` is set from the posting body, or when its
  location is literally "Remote".

## Screening filters

Filters are opt-in: `scripts/filters/<id>.js`, enabled per applicant in
`profile.search.filters`. `scripts/screen_jobs.js` runs them over the saved
posting text, or over card text when none is saved, and its output (counts and
hints) is all a session needs. `.kiro/steering/filter-<id>.md` is for whoever
changes or debugs a filter. To add one, copy `scripts/filters/_template.js`
(including its `hints`) and write its `filter-<id>.md` (what each rule means,
what evidence it quotes, known failure modes).

## Shortlist file

`jobs.js shortlist-file` builds the file from what the tracker holds, so record
facts first (`annotate`, `set ... --note`). Its header names the applicant, the
boards and the commute rule, followed by your `--summary` line. Then:

- **Shortlisted:** jobs shortlisted that day, best first. Columns: `Status | # |
  Job | Company | Board | Workplace | Pay | Commute | Address | Fit | Link |
  jobId`. Status comes first and every row has the jobId, so `jobs.js set`
  rewrites that Status cell when an application moves forward. Fit is the
  `--fit` note.
- **Reachable but weak fit:** `new` jobs with a verified workplace and a fit
  note that are reachable (or remote) but not shortlisted. The fit note says why.
- **Dropped, with reasons:** jobs set to `skipped`, `expired` or
  `failed-abandoned` that day, with their `--note`.
