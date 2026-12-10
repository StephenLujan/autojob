---
inclusion: auto
name: Job board - Indeed
description: Indeed sign-in, search, anti-bot walls, job pages and the Easy Apply form. Load whenever a task searches Indeed, opens Indeed job pages, or applies on Indeed.
---
# Job board: Indeed

Module: `scripts/boards/indeed.js` (id `indeed`). Job ids are `indeed:<jk>`, and
the job URL is `https://www.indeed.com/viewjob?jk=<jk>`.

## Account and sign-in

- The applicant signs in by hand in their own Chrome window, with "Continue
  with Google" or an email code. Google blocks sign-in in automated browsers, so
  never script it.
- `node scripts/pw.js session indeed` visits `myjobs.indeed.com`. A bounce to
  `secure.indeed.com/auth` means signed out.
- Easy Apply pulls name, contact details and resume from the applicant's Indeed
  profile, so keep that profile current (latest resume uploaded).
- A logged-out session makes every job look like it has no apply button. Check
  the session before concluding anything.

## Searching

- `node scripts/pw.js search indeed "<title>" "<location>"` opens
  `indeed.com/jobs?q=…&l=…&radius=<profile radius>&sort=date`.
- Page with `node scripts/pw.js nextPage`. Read 2–3 pages per search.
- Employer names work as queries (e.g. a former employer's name).
- Indeed's commute labels ("20 min") are driving times. Ignore them for
  non-drivers.

## Cloudflare and pacing

- Always search from the applicant's logged-in debug Chrome. A separate
  logged-out Playwright window trips Cloudflare's "Additional Verification
  Required" wall and can't clear it.
- Search-result pages load cleanly.
- Cold navigation straight to a `viewjob?jk=` page is sometimes challenged.
  That is a wall (below): don't retry. After the pause, come in through the
  search results, or have the user open the link in the window and clear the
  gate.
- **One visit per job.** `resolve_addresses.js` (`job-search.md` step 3) loads
  each Indeed job page once and saves its text and apply type. Later TASK 1
  steps read the saved file instead of loading the page again.
- Re-finding a specific listing by searching is unreliable: it may be expired or
  off page one.
- Every Indeed page load waits a jittered 11–18 s after the previous one by
  any script (the module's `pageDelayMs`): `pw.js goto`, `search`, `nextPage`,
  `session`, `resolve_addresses.js` and `verify_shortlist.js`. Outputs show
  `pacedMs` when they waited. A flat ~3 s cadence caused a "Just a moment…"
  loop. `PAGE_DELAY_MIN_MS` / `PAGE_DELAY_MAX_MS` can only slow this, never go
  below it.
- **A wall pauses Indeed for 15 minutes.** If the page title or the first 300
  characters of the page text contain "Just a moment…", "Additional Verification
  Required" or "verify you are human", the script waits about 9 seconds and
  reads the page once more, without reloading. Only if the text is still there
  do `pw.js` and the batch scripts return stop `wall` (with the matched phrase
  and a short quote, also saved in `guard/indeed.json`), and no script loads
  Indeed pages until the time the message gives. A Cloudflare screen that clears
  on its own within that wait is not counted. Each further wall that day doubles
  the pause (30, 60 minutes…, at most 4 hours). If the applicant sees a normal
  Indeed page, that is expected: the pause still runs until its end time, and
  nobody can shorten it. Do not edit or delete `applicants/<id>/guard/indeed.json`,
  and do not load Indeed pages to test whether it has cleared. Tell the user the
  end time, wait, then re-run the same script. It continues with the jobs it left.
- **After the second wall of a day, batch visits stop for that day.** From
  Indeed's second wall on a calendar day (module setting
  `batchStopAfterWalls: 2`), `resolve_addresses.js` and `verify_shortlist.js`
  load no more Indeed pages until midnight. They report the jobs left and exit
  with code 3 (stop `wall`, `batchDay: true`). Tell the user and run them again
  the next day. Other page loads still follow the doubled pause above.
- At the first wall in a run, `resolve_addresses.js` and `verify_shortlist.js`
  stop loading Indeed pages, report the jobs left for a later run, and exit
  with code 3.
- The stop does not name the job that hit the wall. Read the script's closing
  "Stopped Indeed at an anti-bot wall; N job(s) left" line. The first job, in
  the run's order, that still has no saved text (no `postingText` in
  `jobs.js show <jobId>`) is the one that triggered it.
- **Daily budget: 150 Indeed page loads** per applicant
  (`policies.dailyPageBudget.indeed`), resetting at midnight. At the limit
  scripts return stop `budget`.
- Expired listings say "This job has expired on Indeed" at the top. Some
  still appear in search results.

## Apply: Indeed Easy Apply (smartapply)

Use `--ats-type indeed` for `applying:reached-ats`, and `--method indeed-easy-apply`
when recording `applied`. "Apply on company site" leaves Indeed: from there,
`jobs.js set <jobId> applying:reached-ats --ats-url "<url>"` names the `ats-<id>.md`
file to read.

- **Driving the form.** Each page: `scan`, then `fillKnown`, then a fill plan or
  single primitives with `--source` for what it leaves, then `advance
  "Continue"`. On the `review-module`, do STEP 4 of `job-application.md`:
  `pw.js screenshot --review <jobId>`, `jobs.js review <jobId>` shown to the
  applicant verbatim, `jobs.js approve <jobId> --note "…"` under `approve-each`,
  then `pw.js submit <jobId> "Submit application"`. Don't click Submit with
  `click`.
- **Going straight to review with no questions is NORMAL.** When the Indeed
  profile is filled in, "Apply now" can land on the `review-module` with
  nothing to fill. Still do the review, approval and `pw.js submit`.
- **"Target page has been closed" errors.** Route changes detach the main frame,
  so Playwright's title, locators and aria snapshot fail intermittently. `pw.js`
  uses evaluate, which keeps working. A read that fails right after advancing
  usually means the page is mid-transition: wait, then `scan` again.
- **State and similar fields are custom comboboxes** (`div[role="combobox"]`),
  not `<select>`. A sign is that `read` shows "Choose an option to continue"
  while `scan` doesn't list the field. Use `probeSelects`, then
  `comboPickReal "#<id>" "<option>"`.
- **Demographics with identical options.** Several "I choose not to respond"
  radios share the same text. Use `selectRadio "<question text>" "<option>"`, or
  `clickSelector "#<id>"` from `scan`.
- **Number screeners** (`number-input`, "How many years of X?") get the literal
  truthful number, even 0. They are common auto-knockouts.
- **"Qualification check" / "Apply anyway"** (`questions-module/intervention`)
  appears after a truthful answer misses a required qualification. Follow
  `policies.applyDespiteFailedScreener`.
  - Applying anyway is not misrepresentation; the honest answer stands.
  - A following `…/supporting-info` "Reason for applying" box is optional and
    not shared with the employer. Leave it blank.
  - Example: one applicant answered "0" to "1 year hotel experience (required)",
    applied anyway, and later saw "Not selected by employer". That is the
    filter working as expected.
- **Success** is the URL `…/post-apply` with the title "Your application has been
  submitted".

## Known failure modes

- 2026-12-10: wall stop on a Wyetech job page with no visible check. Most likely a
  self-clearing Cloudflare "Just a moment…" screen, read once 2.5 s after load.
  Fixed: the wall is rechecked once after about 9 s and counted only if it persists.
- 2026-12-10: hidden duplicate cards with patterned ids (e.g. `abcdef0123456789`,
  `fedcba9876543210`), each a copy of a real card in its own
  `aria-hidden="true"` container (6 of 74 cards that day; one in the captured
  results fixture). Fixed: `extractCards` skips a card whose hidden container
  holds only that job. Whether loading one would flag the session is unknown.
