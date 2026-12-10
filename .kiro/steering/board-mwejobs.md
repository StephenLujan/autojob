---
inclusion: auto
name: Job board - MWEJobs (Maryland Workforce Exchange)
description: MWEJobs sign-in, search, job pages, the Apply hand-off and the required record-the-application step. Load whenever a task searches, opens, applies to or records a MWEJobs job.
---
# Job board: MWEJobs (Maryland Workforce Exchange)

Module: `scripts/boards/mwejobs.js` (id `mwejobs`). Job ids are
`mwejobs:<MWE job id>`; the number is in each result card's id
(`JCard_<id>`). Job pages are `jobdetails.aspx?enc=…` links taken from result
cards ("View Full Details").

MWE is an older ASP.NET site. Three things shape everything below:
- **A session guard.** Opening the wrong page by URL logs the user out.
- **Silent drops to guest.** Sessions drop to guest without warning.
- **Postback timeouts.** Postbacks can report a timeout even though they worked.

## Account and sign-in

MWE uses a plain username and password (no Google), so you sign in yourself.
The credentials are in the applicant's `.env` as `MWE_USERNAME` / `MWE_PASSWORD`.

`node scripts/pw.js boardAction mwejobs signIn` does the whole sign-in: it opens
the login page, types both values with `fillSecret` (never printed), clicks the
login button (`#ctl00_Main_content_cmdLoginButt`), waits 4 s and checks the
result. One attempt, no retries. *Scripted from the 2026-11-25 notes; not yet run on the live site. On the first run, check each step with `scan` and `screenshot`.*
- `ok: true`: signed in.
- **Stop `login-failed`** ("Your login information is incorrect"): STOP after ONE
  failure. Repeated failures can lock the account. From then on `signIn` and
  `fillSecret` on MWEJobs refuse with stop `login-blocked` for 24 hours, or until
  the applicant changes `applicants/<id>/.env`. Ask the applicant to sign in by
  hand in the Chrome window, or to correct the `.env`. Never edit or delete the
  guard file.
- Stop `needs-applicant`: `MWE_USERNAME` or `MWE_PASSWORD` is missing from the `.env`.
- Stop `layout-changed` (exit 4) or `wrong-page`: a step didn't find what it
  expected. The output names the step and the URL. Report it; don't improvise
  selectors.
- A CAPTCHA or 2FA at login is a hard stop.

The same steps by hand: `pw.js goto "https://mwejobs.maryland.gov/vosnet/LoginIntro2.aspx"`,
`pw.js fillSecret "^User Name" MWE_USERNAME`, `pw.js fillSecret "^Password" MWE_PASSWORD`,
`pw.js clickSelector "#ctl00_Main_content_cmdLoginButt"`, wait a few seconds, then `read`
(it returns stop `login-failed` on the failure page).

`node scripts/pw.js session mwejobs` reports `signedIn: false` while the top menu
shows "Sign In". (Observed as a guest on 2026-11-25; the signed-in reading was
confirmed on 2026-11-26.) The signed-in page does not always show the applicant's
name or email (observed for Stephen Lujan, whose account page showed neither), so the
module sets `showsIdentity: false`: `session` reports no `identity` and `start.js` makes
no right-person check for MWEJobs. Confirm the account by eye in the Chrome window.

**The session drops to guest silently** every ~10–15 minutes and after any
time-out bounce, even while a "Sign Out" link still shows.
- How to tell: `session mwejobs` says `signedIn: false`, or Apply won't register
  interest. On a job page, a missing "Track your application status" link
  (`pageState.trackLink: false` from `session mwejobs --here`) is the surer sign.
- What to do: sign in again and carry on. Several re-logins per session is normal.
- **`session mwejobs` (without `--here`) NAVIGATES** the MWE tab to the search
  form. Never run it while a job page you still need is open; use
  `pw.js --tab mwejobs.maryland.gov session mwejobs --here`, which checks the open
  page without loading anything.

Searching works as a guest. Registering interest (Apply) and recording an
application need a signed-in session.

## Session guard: what you may open by URL

- **One MWE tab only.** A second MWE tab in the same browser (yours or a
  script's) flags the session: the page shows "Multiple Browser Sessions Open"
  and Apply stops working. Fix: close the extra MWE tab, sign in again
  (LoginIntro2.aspx), and reopen the job. Use `--tab mwejobs.maryland.gov` so
  `pw.js` always acts on the one MWE tab.

- **Safe:** the login page, the search form
  `https://mwejobs.maryland.gov/vosnet/jobbanks/jobsearchcriteriaquick.aspx`, and
  job detail links (`jobdetails.aspx?enc=…`) taken from result cards.
- **Never type these URLs:** results pages (`joblistsplit.aspx`, `joblist.aspx`
  with parameters, `jobsearch.aspx`), menu pages, `applicationsx.aspx`, folders.
  They bounce to a Time Out page and LOG THE USER OUT. Reach them by clicking
  links on the page.
- **Postbacks can time out and still work.** An ASP.NET postback (Search, Save,
  Apply) can report a navigation timeout although it succeeded. Check `url` or
  `read` before trying again.
- **A Time Out page pauses MWEJobs for 2 minutes.** The module's `blockedText`
  matches MWE's session time-out page. `pw.js` then returns stop `wall`, and no
  script loads MWEJobs pages for 2 minutes (no doubling). Then sign in again
  (above) and carry on.
- **Daily budget: 300 MWEJobs page loads** per applicant
  (`policies.dailyPageBudget.mwejobs`), resetting at midnight. At the limit
  scripts return stop `budget`.

## Searching (the form)

1. `node scripts/pw.js search mwejobs "<title>" "<location>"` runs the board's
   `search` action: it opens the Standard search form, fills "Job Title,
   Company" and "City, State, County", sets "Within" to "Last 30 days"
   (`#ctl00_Main_content_ddlWithin`), clicks Search
   (`#ctl00_Main_content_btnSearch`), waits about 6 s, checks that the title is
   "Job Search Results", and switches to 100 cards per page (`showAll`).
   *Scripted from the 2026-11-25 notes; not yet run on the live site. On the first run, check each step with `scan` and `screenshot`.*
   - Give the location with the state: "Baltimore, MD". A city alone opens a
     "Refine Location Search" dialog, and the search stops with `wrong-page` and
     a hint: search again with the state, or click the button named exactly that
     city (`pw.js clickExact "Baltimore, MD"`), then `pw.js boardAction mwejobs showAll`.
   - It leaves the other defaults alone: 25-mile radius, Onsite/Hybrid/Remote all
     checked, Sources (Gig and Volunteer start unchecked).
   - To add an occupation group, fill the form by hand instead: `pw.js goto` the
     form (`https://mwejobs.maryland.gov/vosnet/jobbanks/jobsearchcriteriaquick.aspx`),
     `fill "^Job Title, Company" "<title>"`, `fill "^City, State, County" "Baltimore, MD"`,
     `selectOption ctl00_Main_content_ddlWithin "Last 30 days"`,
     `selectOption ctl00_Main_content_ddlOccGroup "Computer and Mathematical Occupations"`,
     `clickSelector "#ctl00_Main_content_btnSearch"`, wait about 6 s, then
     `boardAction mwejobs showAll`. Ignore the header search bar
     (`#univsearchtxtkeyword`, "Keywords" / "Location"); it's a different widget.
2. `pw.js extractJobs` reads up to 100 cards: title, employer, location, salary,
   occupation, source type, age, snippet (`cardText`), match score, and whether
   interest was already expressed.
3. `pw.js nextPage`, then `extractJobs` again. Paging is JavaScript: the URL
   never changes, and a 100-card page takes 10–30 s to render. `nextPage` waits
   until the cards change.

What to expect:
- A search for "software engineer" within 25 miles of Baltimore over the last
  30 days returns about 2,000 jobs (21 pages of 100). Most are defense-corridor
  roles (Fort Meade, Annapolis Junction). With the `clearance` filter, about 80%
  are screened out (706 jobs → 131 left on 2026-11-25).
- Results are sorted by relevance. The same posting often appears several times
  as reposts; `possibleDuplicateOf` flags them.
- Cards show the source TYPE (Job Distributor, Corporate, Recruiter, Private Job
  Board, National Labor Exchange), not the site. "Private Job Board" mixes
  ClearanceJobs and Dice; Dice hides clearance lines in a skills blob.
- The card summary and its "Work Onsite" icon are unreliable. Verify from the
  description (`job-search.md` step 6).
- "You match N% of the Skills Required" compares the job to the applicant's MWE
  profile. It shows 0% when signed out.

## Job pages

- Open with `pw.js goto "<job url>"` (the card's View Full Details link). Read
  the "Job Description" section. Ignore the "Other Local Jobs from <employer>"
  carousel.
- The page also lists the source ("Source: Job Distributor  Web Site:
  www.ziprecruiter.com  …  Job #: …"), work type, schedule, job type and posted date.
- **There are no street addresses, only the city.** `resolve_addresses.js`
  (reported as `skippedNoJobUrl`) and `verify_shortlist.js` (`NOT CHECKED`) skip
  MWEJobs jobs: stored job links stop working (below) and the pages never show a
  street address, so a batch visit could only waste a page load. Read an MWE job
  from its result card, one job at a time. For a hybrid or onsite job, look up
  the employer's office (`job-search.md` step 6).
- **Stored job links are NOT durable (corrected 2026-11-30).** The earlier
  note (2026-11-25) said a `jobdetails.aspx?enc=…` link opened the same job
  later. That did not hold up: stored links stop working. Treat a link as valid
  only within the session and search that produced it. Work ONE JOB AT A TIME:
  search, open that job from its result card, apply, and (while the same
  session is open) do the `mwe-record` follow-up. Don't shortlist MWE jobs by
  link for later. To come back to a job, re-find it by exact title plus
  employer (below). `jobs.json` `url` for MWE jobs is a hint, not a way back.
- **Signed-out views differ.** A stored link opened while signed out shows the
  job but not the applicant's own state ("already expressed interest", "Track
  your application status"). Sign in before judging whether interest
  registered.
- If a link is truly lost, re-find the job by searching its exact title (plus
  the employer).
- **MWE can fail with a System Error page, an HTTP 500 or `ERR_HTTP2_PROTOCOL_ERROR`
  (seen 2026-11-30).** Treat it as a stop: tell the applicant, don't retry in a
  loop, and try again later. Don't reload, re-search or re-sign-in repeatedly.
- **The session silently drops to guest during a long ATS application**
  (seen 2026-11-30, a Workday application). After returning to MWE, sign in again
  (`pw.js boardAction mwejobs signIn`), then re-find the job by search:
  `pw.js search mwejobs "<exact title>" "<city>, <state>"` (for example
  "Owings Mills, MD"), then click "View Full Details" inside that job's card
  `#JCard_<id>`. Once interest registered, the card shows "Applied <date time>",
  and `recordApplication` works from the job page that opens. (`pw.js read`
  output can be cut short before the Track link; check it with
  `session mwejobs --here`, not by searching `read` text.)

## Keep the MWE job page open while applying (the default routine)

Job links aren't durable, and every submitted application needs the `mwe-record`
follow-up from the job page. So:
1. Open the job from its result card and click Apply (below). The employer site
   opens in a new tab; the MWE job page stays open in its own tab.
2. Do the whole employer application in the employer's tab (`--tab <its host>`).
   Don't touch the MWE tab: no `goto`, no `session mwejobs` without `--here`, no
   `keepOnly` that would close it.
3. After the Submit is confirmed and `jobs.js set <jobId> applied` is done, close
   the employer tab (`pw.js keepOnly mwejobs`) and run
   `pw.js --tab mwejobs.maryland.gov session mwejobs --here`.
   - `signedIn: true` and `pageState.trackLink: true`: run `recordApplication`
     right there (After applying, step 2).
   - Otherwise the session dropped (likely after 10–15 minutes on the employer
     site). Sign in again (that leaves the job page), then re-find the job by
     search as described above, and record from the page that opens.

## Apply (MWE hands off to the source site)

MWE has no application form of its own. Apply registers the applicant's
interest with MWE, then sends them to the source. That is either the employer's
application site, or a chain of redirects (e.g. `<employer>.dejobs.org` →
`rr.jobsyn.org` → the employer's careers page → its ATS, or ZipRecruiter).
Sign in first.

1. On the job page, click Apply with a REAL mouse click:
   `pw.js --tab mwejobs.maryland.gov clickReal "#ctl00_Main_content_JAapplybutton"`.
   This registers interest and opens the source site in a NEW TAB (`newTabs` in
   the output). Work in that tab with `--tab "<part of its URL>"`, e.g.
   `--tab icims.com`. (Confirmed 2026-11-25.)
   - Nothing opened: check `session mwejobs --here` (dropped to guest?) and the
     "Multiple Browser Sessions Open" problem above, then try once more.
   - `pw.js boardAction mwejobs applyHere` (the old same-tab postback trick) is
     a fallback only. On 2026-11-25 it sent the postback but nothing happened.
   - The redirect may open two copies of the employer page. Close one.
2. Click through each "Apply Now" redirect until you reach the employer's
   application. Then run
   `jobs.js set <jobId> applying:reached-ats --ats-url "<url>"` and read the
   `ats-<id>.md` file it names under `read`.
3. **MWE-hosted postings** (source "MWEJobs") lead to a "How to Apply" page with
   "Apply at Company Website". Click it; the same steps follow.
4. **Dead employer link** (404, "position filled", or a bounce to a generic
   search page): run `jobs.js set <jobId> failed-abandoned --note "employer apply link dead"`.
   Do NOT record it on MWE.

If the applicant applied on the employer's site directly (for example because
Apply would never register), MWE has no interest on record. Step 2 of "After
applying" registers it first.

## After applying: record the application on MWEJobs (REQUIRED, follow-up `mwe-record`)

Every job found on MWEJobs that was actually submitted is recorded on MWE as a
work-search record. `jobs.js` adds this follow-up when the job is marked
`applied`, and `jobs.js next` keeps serving it until it's done. Only record real
submissions, never an attempt that didn't go through.

1. If the job page is still open from the Apply step, check it with
   `pw.js --tab mwejobs.maryland.gov session mwejobs --here` and record from it
   when `signedIn` and `pageState.trackLink` are both true ("Keep the MWE job page
   open while applying"). Otherwise sign in (`pw.js boardAction mwejobs signIn`)
   and re-find the job by searching its exact title with its city and state
   (stored URLs are not durable; `pw.js goto "<job url>"` is only worth one try).
2. Fill the record form:
   `pw.js --tab mwejobs.maryland.gov boardAction mwejobs recordApplication "Applied online via <ATS URL>, <role>, <YYYY-MM-DD>." --job <jobId>`.
   It clicks the on-page "Track your application status" link (it goes to
   `applicationsx.aspx`; never type that URL), sets "Did you contact this
   employer?" to Yes, "Initial Contact Method" to "Using MWE Website", clicks
   the "Today" link of "First Contacted Employer Representative" only when that
   date is blank, and types the note. **It never saves.** What it set goes to
   the job's `mwe-record` answers log, which step 3's review shows.
   *Scripted from the 2026-11-25 notes; not yet run on the live site. On the first run, check each step with `scan` and `screenshot`.*
   - **Check the date.** `report.appliedForJobDate` is the "Applied for Job"
     date already on the form. It comes from the agent's clock, which may be UTC
     and already tomorrow in Eastern time late at night. It must be the
     applicant's Eastern date of the application (`todayThere` is today in
     Eastern time). If it's wrong, find that date field with `scan` and `fill`
     it, adding `--tab applicationsx.aspx --job <jobId> --followup mwe-record`
     so step 3's review shows it. The date fields are Telerik RadDateInput
     boxes (`..._txtApplyDate_dateInput` is what you see; the hidden
     `..._txtApplyDate` holds the value that is saved). `pw.js fill "#<id>_dateInput" "MM/DD/YYYY"`
     types the date with real key presses and Tab, and the result's `committed`
     is the hidden input's value (ISO, e.g. `2026-12-01`): check it matches.
     A plain value change used to leave the hidden value as it was (2026-11-30).
   - **The date is the Eastern date the employer application was SUBMITTED,**
     not the day Apply was clicked on MWE. A late-night application can cross
     midnight (submitted at 00:30 is the next day): use the date on the
     employer's confirmation.
   - **The "Today" link sets the date to today. It does not clear a filled
     date.** Observed once, 2026-11-30: clicking "Today" next to a filled date
     changed it to 2026-12-01. This contradicts the earlier note that it clears
     the date; that note was wrong or the behavior changed, so don't rely on
     either: click "Today" only on a BLANK date, and read the date back with
     `scan` after any click. (Observed once; recheck on the next run.)
   - Leave Interest level "Interested" and the later status rows (interviews,
     hired) blank.
   - **Stop `wrong-page` at the `expectUrl` step:** the "Track your application
     status" link is missing, so interest never registered:
     1. Run `pw.js boardAction mwejobs applyHere` once. This registers interest
        and may open the employer's site. Return with `pw.js keepOnly "mwejobs"`.
        Unconfirmed: on 2026-11-25 `applyHere` sent the postback and nothing happened.
     2. Reload the job page (`pw.js goto "<job url>"`), then run
        `recordApplication` again.
   - **Stop `layout-changed`:** a field wasn't found. Run `scan` and fill the
     rest by hand, adding `--tab applicationsx.aspx --job <jobId> --followup mwe-record`
     to each call (so step 3's review shows what you set):
     `selectRadio "Did you contact" "Yes"`, `selectOption "Initial Contact Method" "Using MWE Website"`,
     `clickSelector "#ctl00_Main_content_ucOnlineApplication_lnkToday1"` (blank
     date only), and `fill` the Notes. Report which step failed.
3. Save through the submit gate: this record is a work-search record, so it is
   treated like a Submit (a screenshot and the applicant's approval).
   1. `pw.js --tab applicationsx.aspx screenshot --review <jobId> --followup mwe-record`
      and check the image.
   2. `node scripts/jobs.js review <jobId> --followup mwe-record`, shown to the
      applicant verbatim, then `node scripts/jobs.js approve <jobId> --followup mwe-record --note "<what they said>"`.
   3. `pw.js --tab applicationsx.aspx submit <jobId> --followup mwe-record`. It
      clicks the record form's Save (`#ctl00_Main_content_ucOnlineApplication_btnSave`)
      through the gate. Save is a postback and may report a timeout even when it
      worked: confirm the URL went from `applicationsx.aspx` back to
      `jobdetails.aspx`. To double-check, click "Track your application status"
      again and read the saved values. Leave the form with
      `pw.js clickAccept "<cancel selector>"` on Cancel, which accepts the
      confirm() it raises, or don't cancel at all: nothing is saved until Save.
      Don't click Cancel with `clickSelector`: the confirm() fires after pw.js
      exits, leaves the tab blocked, and on 2026-11-30 the page then failed with
      `ERR_HTTP2_PROTOCOL_ERROR`.
4. Run `node scripts/jobs.js followup <jobId> mwe-record done --note "recorded MM/DD/YYYY, Using MWE Website"`.
   - If it can't be recorded (no MWE job to record against, or interest won't
     register), run `followup <jobId> mwe-record not-possible --note "<why>"` and
     tell the user.

## Known failure modes
- 2026-11-25: the login was rejected because the password contains `#` and the
  `.env` value wasn't quoted, so dotenv cut it at the `#`. Quote such values;
  `applicant.js show` warns about it.
- 2026-11-25: first full run worked end to end. Sign in, search, extract,
  screen, verify, real-click Apply to the employer's iCIMS, submit, then
  record on applicationsx.aspx.
- 2026-11-25: the Standard form's "Job Number" box doesn't filter when you press
  the Standard Search button (10,000+ results). Re-find jobs by title instead.
- 2026-11-25: the old shortlist's stored `enc` links were truncated to the same
  64-character prefix (an artifact of the old browser tool), so they all looked
  alike and none worked. The imported history therefore has no MWE links.
- Paging: a 100-card page takes 10–30 s to render after Next.
