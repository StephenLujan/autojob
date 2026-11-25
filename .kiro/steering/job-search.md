---
inclusion: auto
name: Job search and shortlisting (Indeed, address lookup, commute filter)
description: TASK 1, building a dated shortlist for the active applicant. Covers searching Indeed from the live logged-in Chrome, extracting jobs, Cloudflare handling, resolving real street addresses, the commute (transit or driving) filter rules, and the shortlist file template. Load when searching for jobs, checking commutes, or writing a shortlist.
---
# TASK 1: build a fresh dated shortlist

**Goal:** find as many jobs as truly qualify for the active applicant, and write
`applicants/<id>/jobs/shortlist-YYYY-MM-DD.md`.

**Interaction:** speak up only at the start, and only if sign-in is needed. Then
run to completion and present the finished shortlist. Interrupt only for a
blocker such as persistent Cloudflare. This task applies to nothing.

## Steps

1. **Search the live session.** Do this with `pw.js` against the applicant's
   logged-in Chrome, never with a separate logged-out browser: Cloudflare blocks
   those and they can't clear it. For each title × location in `profile.search`:
   - `node scripts/pw.js goto "https://www.indeed.com/jobs?q=<title>&l=<location>&radius=<radiusMiles>&sort=date"`
     (URL-encode the query and location).
   - `node scripts/pw.js url`, or `read`, to confirm results loaded.
   - `node scripts/pw.js extractJobs` merges new jobIds into `jobs.json` with
     status `new`. Jobs already tracked are left alone.
   - Page with `node scripts/pw.js click "Next Page"` (or
     `clickSelector "[data-testid=pagination-page-next]"`) and run `extractJobs` on
     each page, 2–3 pages per search.
   - Widen the pool with adjacent titles from the applicant's history, and
     employer-name searches for their former employers and similar ones.
   - **Cloudflare challenge:** retry the `goto` once or twice. If it persists, ask
     the user to clear the gate in the open window, then run `extractJobs` again.
2. **Quick triage (optional, saves time).** Run `node scripts/jobs.js list --status new`.
   Mark obvious misfits skipped with a reason, e.g.
   `node scripts/jobs.js set <jobId> skipped --note "needs CDL"`. Misfits include:
   a different field, a license or certification they lack, a level well above
   theirs, anything in `search.avoid`, and mobile roles for someone without a car.
   Each job skipped here saves a slow Indeed page load in step 3.
3. **Resolve street addresses** (skip steps 3–5 if `commute.mode` is `OFF`):
   `node scripts/resolve_addresses.js`. This is slow on purpose (~11–18 s per page)
   to stay under Indeed's rate limit. For Cloudflare-blocked jobs, wait **~3
   minutes** before re-running; shorter cooldowns don't reliably clear. Re-running
   never helps a "no street address on page" job, because Indeed doesn't publish
   one. Use step 5 for those.
4. **Commute check:** `node scripts/check_commute.js --all`.
5. **Look up named fixed sites by hand.** For a specific hotel, hospital,
   restaurant, store or facility with no address on Indeed, find the real street
   address on the web (company site, hotel/hospital pages, MapQuest, state license
   lists). Then run
   `node scripts/check_commute.js --set-address <jobId> "<full street address>"`.
   This stores the address and routes it. Do it for every zip-centroid job you
   would otherwise shortlist, especially near the time limit.
6. **Assemble.** Keep only open jobs that meet all of these:
   - `commute.reachable === true` AND `commute.precision === 'street'` (any job when
     mode is `OFF`);
   - fit the applicant (`profile.js`, `notes.md`, `search.avoid`);
   - have no hard requirement the applicant lacks. Check the posting
     (`pw.js goto <url>`, then `read`) for licenses, certifications, years
     required, age 21, or needing a car.

   Rank by fit. Record every dropped job with its reason (minutes over, transfer,
   zip-centroid unverified, requirement missing) so decisions stay traceable.
7. **Mark the shortlist:** `node scripts/jobs.js shortlist <id1> <id2> ...`, best
   first. This sets status, rank and date.
8. **Optional:** `node scripts/verify_shortlist.js` tags each job Easy Apply or
   company site, and marks expired ones.
9. **Write the shortlist file** from the template below, then present it.

## Commute rules

The applicant's rule lives in `profile.commute`: mode, `maxMinutes`, and
`maxTransfers` (transit only). `check_commute.js` enforces it with the Google
Routes API.

- **Street address or it doesn't count.** A `zip-centroid` verdict routes to the
  middle of a ZIP code and is PROVISIONAL. Never shortlist on it. Real cases that
  flipped once routed to the street address: 28 → 58 min, 39 → 54, 28 → 75, and
  22 → 65 (an airport terminal). Trust the street-address result over intuition
  and over "looks close on a map".
- **Ignore Indeed's commute labels for non-drivers.** They are driving times. One
  job labeled "20 min" took 65 min by transit.
- **Red flags for non-drivers:** mobile or multi-site roles ("willingness to
  travel", "various facilities", residential cleaning, event staff at changing
  venues) have no fixed site and usually need a car, so disqualify them. At
  airports, the ZIP centroid sits far from the terminal, and the job also needs a
  security badge; street-verify the terminal or drop the job.
- **Changing the rule:** edit `profile.commute`, note the decision and date in
  `notes.md`, then run `check_commute.js --all` (one Routes request per job).
- **Drivers:** set mode `DRIVE`. Transfers don't apply. Times are free-flow (no
  traffic), so leave margin for rush-hour shifts.
- `node scripts/check_commute.js --test "<address>"` routes one address without
  touching any data. Use it for what-if checks.

## Shortlist template

The first column must be `Status` and each row must include the jobId.
`jobs.js set` rewrites that Status cell when an application moves forward.

```markdown
# Job Shortlist: YYYY-MM-DD (<applicant id>)
Commute rule: <mode>, ≤ <maxMinutes> min, ≤ <maxTransfers> transfers, street-verified.
> What this run searched (titles, areas), how many listings were found, and how many addresses were resolved.

## Shortlisted
| Status | # | Job | Company | Pay | Commute | Address | Fit | Link | jobId |
|---|---|---|---|---|---|---|---|---|---|
| shortlisted | 1 | **Customer Service Associate** | Example Co | $15–$19/hr | 20 min, 0 transfers, <line> | 36 Light St, Baltimore 21202 | Why it fits, in one line | [open](https://www.indeed.com/viewjob?jk=<jobId>) | <jobId> |

## Reachable but weak fit (not recommended)
| Job | Company | Pay | Commute | Why flagged | Link |
|---|---|---|---|---|---|

## Dropped, with reasons
- <Job> @ <Company>: 48 min + 1 transfer (Indeed label said 15 min)
```

## Indeed navigation notes (Cloudflare)

- Cold navigation to individual job pages is sometimes challenged. A direct
  `goto` of a `viewjob?jk=...` URL works intermittently. When challenged, retry,
  come in through search results, or have the user open the link in the window
  and clear the gate.
- Search-result pages load cleanly. Re-finding a specific listing by searching is
  unreliable, though: it may be expired or not on page one.
- A logged-out session makes every job look like it has no apply button.
  Always confirm the session first.
