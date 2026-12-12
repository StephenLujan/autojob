---
inclusion: auto
name: Job board - MWEJobs (Maryland Workforce Exchange)
description: MWEJobs sign-in, the session guard, searching, job pages, the Apply hand-off and the required record-the-application follow-up. Load whenever a task searches MWEJobs, or applies to or records an MWEJobs job.
---
# Job board: MWEJobs (Maryland Workforce Exchange)

Module: `scripts/boards/mwejobs.js` (id `mwejobs`). Job ids are
`mwejobs:<MWE job id>`; the number is in each result card's id (`JCard_<id>`).
Job pages are `jobdetails.aspx?enc=…` links taken from result cards ("View Full
Details").

MWE is an older ASP.NET site. Three things shape everything below:
- **A session guard.** Opening the wrong page by URL logs the user out.
- **Silent drops to guest.** Sessions drop to guest without warning.
- **Postback timeouts.** Postbacks can report a timeout even though they worked.

## Account and sign-in

MWE uses a plain username and password (no Google), so you sign in yourself. The
credentials are the applicant's `MWE_USERNAME` / `MWE_PASSWORD`. Never open the
`.env` with any tool: the variable names are all you need.

`node scripts/pw.js boardAction mwejobs signIn` does the whole sign-in: it opens
the login page, types both values with `fillSecret` (never printed), clicks
`#ctl00_Main_content_cmdLoginButt` and checks the result. ONE attempt, no
retries. *Scripted from the 2026-11-25 notes; not yet run on the live site. On
the first run, check each step with `scan` and `screenshot`.*
- **Stop `login-failed`** ("Your login information is incorrect"): STOP after
  ONE failure. Repeated failures can lock the account, so `signIn` and
  `fillSecret` then refuse with stop `login-blocked` for 24 hours. Ask the
  applicant to sign in by hand in the Chrome window, or to correct the `.env`.
  Never edit or delete the guard file.
- Stop `needs-applicant`: a credential is missing from the `.env`.
- Stop `layout-changed` (exit 4) or `wrong-page`: a step didn't find what it
  expected; the output names the step and URL. Report it, don't improvise
  selectors.
- A CAPTCHA or 2FA at login is a hard stop.

The signed-in page doesn't always show the applicant's name, so the module sets
`showsIdentity: false` and `start.js` makes no right-person check here. Confirm
the account by eye in the Chrome window.

### The session drops to guest silently

It happens every ~10–15 minutes, after any time-out bounce, and during a long
application on an employer's site, even while a "Sign Out" link still shows.
- **Test it:** `pw.js --tab mwejobs.maryland.gov session mwejobs --here`.
  `signedIn: false`, or `pageState.trackLink: false` on a job page, means it
  dropped. That link is the surer sign, and `read` text can be cut short before
  it. **`session mwejobs` without `--here` NAVIGATES** the MWE tab to the search
  form: never run it while a job page you still need is open.
- **Fix:** sign in again and carry on; several re-logins per session is normal.
  Signing in leaves the job page, so re-find the job by search afterwards.

Searching works as a guest. Apply and recording an application need a signed-in
session.

## Session guard: what you may open by URL

- **One MWE tab only.** A second MWE tab flags the session ("Multiple Browser
  Sessions Open") and Apply stops working. Fix: close the extra tab, sign in
  again, reopen the job. Use `--tab mwejobs.maryland.gov` on every `pw.js` call.
- **Safe to open by URL:** the login page, the search form
  `https://mwejobs.maryland.gov/vosnet/jobbanks/jobsearchcriteriaquick.aspx`,
  and job detail links (`jobdetails.aspx?enc=…`) taken from result cards.
- **Never type these URLs:** results pages (`joblistsplit.aspx`, `joblist.aspx`
  with parameters, `jobsearch.aspx`), menu pages, `applicationsx.aspx`, folders.
  They bounce to a Time Out page and LOG THE USER OUT. Reach them by clicking
  links on the page.
- **Postbacks can time out and still work.** Search, Save and Apply can report a
  navigation timeout although they succeeded: check `url` or `read` before
  trying again.
- **A Time Out page is stop `wall`.** No script loads MWEJobs pages for 2
  minutes (no doubling). Follow the wall rule in `job-hunting.md` →
  Non-negotiables: tell the user, carry on elsewhere, and retry only after they
  say they cleared it. The 2 minutes is when the pause expires, not permission to
  retry: that rule overrides it. Then sign in again.
- **Daily budget: 300 MWEJobs page loads** per applicant, resetting at midnight.
  At the limit scripts return stop `budget`.
- **A System Error page, HTTP 500 or `ERR_HTTP2_PROTOCOL_ERROR`** is a stop: tell
  the applicant and try again later. Never reload, re-search or re-sign-in in a
  loop.

## Searching (the form)

1. `node scripts/pw.js search mwejobs "<title>" "<location>"` runs the board's
   `search` action: it fills the Standard form's "Job Title, Company" and "City,
   State, County", sets "Within" to "Last 30 days", clicks Search, checks the
   title is "Job Search Results", and switches to 100 cards per page (`showAll`).
   It leaves the other defaults alone (25-mile radius, Onsite/Hybrid/Remote
   checked, Gig and Volunteer unchecked). *Scripted from the 2026-11-25 notes;
   not yet run on the live site. On the first run, check each step with `scan`
   and `screenshot`.*
   - Give the location WITH the state: "Baltimore, MD". A city alone opens a
     "Refine Location Search" dialog and the search stops with `wrong-page`:
     search again with the state, or `pw.js clickExact "Baltimore, MD"` then
     `pw.js boardAction mwejobs showAll`.
   - To add an occupation group, fill the form by hand on the form URL:
     `fill "^Job Title, Company"`, `fill "^City, State, County"`,
     `selectOption ctl00_Main_content_ddlWithin "Last 30 days"`,
     `selectOption ctl00_Main_content_ddlOccGroup "<group>"`,
     `clickSelector "#ctl00_Main_content_btnSearch"`, then
     `boardAction mwejobs showAll`. Ignore the header search bar
     (`#univsearchtxtkeyword`); it is a different widget.
2. `pw.js extractJobs` reads up to 100 cards.
3. `pw.js nextPage`, then `extractJobs` again. Paging is JavaScript: the URL
   never changes and a 100-card page takes 10–30 s to render, so `nextPage`
   waits until the cards change.

What to expect: most results are defense-corridor roles, and with the
`clearance` filter most are screened out. Reposts are common
(`possibleDuplicateOf` flags them). Cards show the source TYPE, not the site,
and "Private Job Board" mixes ClearanceJobs and Dice, which hides clearance
lines in a skills blob. **The card summary and its "Work Onsite" icon are
unreliable:** verify from the description (`job-search.md` step 6).

## Job pages

- Open with `pw.js goto "<job url>"` (the card's View Full Details link). Read
  the "Job Description" section; ignore the "Other Local Jobs" carousel.
- **There are no street addresses, only the city.** `resolve_addresses.js`
  (`skippedNoJobUrl`) and `verify_shortlist.js` (`NOT CHECKED`) skip MWEJobs
  jobs. Read an MWE job from its result card, one job at a time. For a hybrid or
  onsite job, look up the employer's office (`job-search.md` step 6).
- **Stored job links are NOT durable**: a link is valid only within the session
  and search that produced it. So work ONE JOB AT A TIME: search, open that job
  from its card, apply, and do the `mwe-record` follow-up while that session is
  still open. Don't shortlist MWE jobs by link for later. To come back to a job,
  re-find it by exact title plus employer: `pw.js search mwejobs "<exact title>"
  "<city>, <state>"`, then click "View Full Details" in that job's card
  `#JCard_<id>`. `jobs.json` `url` for an MWE job is a hint, not a way back.
- **Signed-out views differ:** a link opened while signed out shows the job but
  not the applicant's own state ("already expressed interest", the Track link).
  Sign in before judging whether interest registered.

## Keep the MWE job page open while applying (the default routine)

1. Open the job from its result card and click Apply (below). The employer site
   opens in a NEW TAB; the MWE job page stays in its own tab.
2. Do the whole employer application in the employer's tab (`--tab <its host>`).
   Don't touch the MWE tab: no `goto`, no `session mwejobs` without `--here`, no
   `keepOnly` that would close it.
3. After the Submit is confirmed and `jobs.js set <jobId> applied` is done, close
   the employer tab (`pw.js keepOnly mwejobs`) and check the MWE tab with
   `session mwejobs --here`. Both `signedIn` and `pageState.trackLink` true: run
   `recordApplication` right there. Otherwise the session dropped: sign in again,
   re-find the job by search, and record from the page that opens.

## Apply (MWE hands off to the source site)

MWE has no application form of its own. Apply registers the applicant's interest
with MWE, then sends them to the source: the employer's application site, or a
chain of redirects. Sign in first.

1. On the job page, click Apply with a REAL mouse click:
   `pw.js --tab mwejobs.maryland.gov clickReal "#ctl00_Main_content_JAapplybutton"`.
   This registers interest and opens the source site in a NEW TAB (`newTabs` in
   the output). Work in that tab with `--tab "<part of its URL>"`.
   - Nothing opened: check `session mwejobs --here` (dropped to guest?) and the
     "Multiple Browser Sessions Open" problem above, then try once more.
   - `pw.js boardAction mwejobs applyHere` (the old same-tab postback) is a
     fallback only; on 2026-11-25 nothing happened.
   - The redirect may open two copies of the employer page. Close one.
2. Click through each "Apply Now" redirect until you reach the employer's
   application, then `jobs.js set <jobId> applying:reached-ats --ats-url "<url>"`
   and read the `ats-<id>.md` file it names under `read`.
3. **MWE-hosted postings** (source "MWEJobs") lead to a "How to Apply" page with
   "Apply at Company Website". Click it; the same steps follow.
4. **Dead employer link** (404, "position filled", or a bounce to a generic
   search page): `jobs.js set <jobId> failed-abandoned --note "employer apply
   link dead"`. Do NOT record it on MWE.

## After applying: record the application on MWEJobs (REQUIRED, follow-up `mwe-record`)

Every job found on MWEJobs that was actually submitted is recorded on MWE as a
work-search record. `jobs.js` adds this follow-up at `applied` and `jobs.js
next` keeps serving it until it's done. **Record only real submissions**, never
an attempt that didn't go through.

1. Reach the job page signed in: the tab you kept open (`session mwejobs --here`
   must report `signedIn` and `pageState.trackLink` true), or sign in and
   re-find the job by searching its exact title with its city and state.
2. Fill the record form:
   `pw.js --tab mwejobs.maryland.gov boardAction mwejobs recordApplication "Applied online via <ATS URL>, <role>, <YYYY-MM-DD>." --job <jobId>`.
   It clicks the on-page "Track your application status" link (it goes to
   `applicationsx.aspx`; never type that URL), sets "Did you contact this
   employer?" to Yes and "Initial Contact Method" to "Using MWE Website", clicks
   the "Today" link only when that date is blank, and types the note. **It never
   saves.** What it set goes to the job's `mwe-record` answers log, which step
   3's review shows. *Scripted from the 2026-11-25 notes; not yet run on the
   live site. On the first run, check each step with `scan` and `screenshot`.*
   - **Check the date.** `report.appliedForJobDate` comes from the agent's clock,
     which may be UTC and already tomorrow in Eastern time. It must be the
     EASTERN date the employer application was SUBMITTED (`todayThere` is today
     in Eastern time), not the day Apply was clicked; use the employer's
     confirmation date. Wrong: find the field with `scan`, then
     `pw.js fill "#<id>_dateInput" "MM/DD/YYYY"` (a Telerik RadDateInput: check
     the result's `committed` ISO value), adding `--tab applicationsx.aspx --job
     <jobId> --followup mwe-record` so the review shows it.
   - **The "Today" link sets the date to today; it does not clear a filled
     date.** Click it only on a BLANK date, and read the date back with `scan`.
   - Leave Interest level "Interested" and the later status rows blank.
   - **Stop `wrong-page` at the `expectUrl` step:** the Track link is missing, so
     interest never registered. Run `pw.js boardAction mwejobs applyHere` once
     (it may open the employer's site; return with `pw.js keepOnly "mwejobs"`),
     reload the job page, then run `recordApplication` again.
   - **Stop `layout-changed`:** a field wasn't found. Run `scan`, report which
     step failed, and fill the rest by hand with `--tab applicationsx.aspx --job
     <jobId> --followup mwe-record` on each call:
     `selectRadio "Did you contact" "Yes"`,
     `selectOption "Initial Contact Method" "Using MWE Website"`,
     `clickSelector "#ctl00_Main_content_ucOnlineApplication_lnkToday1"` (blank
     date only), `fill` the Notes.
3. **Save through the submit gate**, because a work-search record is treated like
   a Submit:
   1. `pw.js --tab applicationsx.aspx screenshot --review <jobId> --followup mwe-record`,
      then look at the image.
   2. `node scripts/jobs.js review <jobId> --followup mwe-record`, pasted to the
      applicant word for word, then
      `node scripts/jobs.js approve <jobId> --followup mwe-record --note "<what they said>"`.
   3. `pw.js --tab applicationsx.aspx submit <jobId> --followup mwe-record`
      clicks the form's Save (`#ctl00_Main_content_ucOnlineApplication_btnSave`)
      through the gate. Save is a postback and may report a timeout even when it
      worked: confirm the URL went back to `jobdetails.aspx`.
   - Nothing is saved until Save, so you may simply leave the form. To cancel,
     use `pw.js clickAccept "<cancel selector>"`, never `clickSelector` (the
     `confirm()` then fires after pw.js exits and blocks the tab).
4. `node scripts/jobs.js followup <jobId> mwe-record done --note "recorded MM/DD/YYYY, Using MWE Website"`.
   Can't be recorded (no MWE job to record against, or interest won't register):
   `followup <jobId> mwe-record not-possible --note "<why>"`, and tell the user.

## Known failure modes
- 2026-11-25: a login rejected because the `.env` password contains `#` and
  wasn't quoted, so dotenv cut it there. `applicant.js show` warns about it.
- 2026-11-25: the Standard form's "Job Number" box doesn't filter (10,000+
  results). Re-find jobs by title instead.
- 2026-11-30: `clickSelector` on the record form's Cancel left the tab blocked
  and the page then failed with `ERR_HTTP2_PROTOCOL_ERROR`.
