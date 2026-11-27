---
inclusion: auto
name: Job board - Indeed
description: Indeed-specific sign-in, searching, Cloudflare/anti-bot handling, job-page navigation, and the Indeed Easy Apply (smartapply) form. Load whenever a task searches Indeed, opens Indeed job pages, or applies through Indeed Easy Apply.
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
- Re-finding a specific listing by searching is unreliable: it may be expired or
  off page one.
- Every Indeed page load waits a jittered 11–18 s after the previous one by
  any script (the module's `pageDelayMs`): `pw.js goto`, `search`, `nextPage`,
  `session`, `resolve_addresses.js` and `verify_shortlist.js`. Outputs show
  `pacedMs` when they waited. A flat ~3 s cadence caused a "Just a moment…"
  loop. `PAGE_DELAY_MIN_MS` / `PAGE_DELAY_MAX_MS` can only slow this, never go
  below it.
- **A wall pauses Indeed for 15 minutes.** On a "Just a moment…" or
  "Additional Verification Required" page, `pw.js` returns stop `wall` and no
  script loads Indeed pages until the time it names. Each further wall that day
  doubles the pause (30, 60 minutes…, at most 4 hours). A person clears the
  check in the Chrome window; the pause ends at that time either way. Never
  edit or delete `applicants/<id>/guard/indeed.json`.
- At the first wall in a run, `resolve_addresses.js` and `verify_shortlist.js`
  stop loading Indeed pages, report the jobs left for a later run, and exit
  with code 3.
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
