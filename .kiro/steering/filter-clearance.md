---
inclusion: auto
name: Filter - security clearance
description: How to use and read the opt-in security-clearance screening filter (scripts/filters/clearance.js, run by screen_jobs.js) and the clearance decision ladder for applicants without an active clearance, especially around the DC-Baltimore defense corridor. Load when an applicant's profile.search.filters includes "clearance", or when judging a posting's clearance requirement.
---
# Filter: security clearance

For applicants with NO active security clearance (US citizens who could obtain
one) searching where many jobs require one, such as the DC–Baltimore corridor
around Fort Meade, NSA and BWI. Enable it with
`profile.search.filters: ['clearance']`.

## Running it

`node scripts/screen_jobs.js --skip`, after each `extractJobs` batch or once
before triage. It classifies every new job from its title, company, location
and card text (`cardText`).

| Bucket | Meaning | `--skip` |
|---|---|---|
| GOOD_EMP | known commercial/academic/health employer, no clearance signal | keep: open and verify first |
| KEEP | no clearance signal found | keep: the main pool |
| OBTAIN | "able to obtain" language, no day-one signal | keep: eligible, low odds |
| REVIEW | clearance-ish signal, not clearly active/day-one | keep: OPEN EVERY ONE and read the clearance line |
| ACTIVE | active / day-one clearance required | skipped |
| CORRIDOR | defense-corridor location, no explicit signal | skipped (likely cleared) |
| CJ_UNKNOWN | ClearanceJobs source, no explicit signal | skipped (likely cleared) |

**It's a pre-filter over terse card text, not a verdict.** KEEP and GOOD_EMP
only mean no signal matched. Regexes miss new phrasings, and some boards
(Dice listings, for one) hide the clearance line in a skills blob. ALWAYS
read the clearance line in the posting body before shortlisting, then record
it with `jobs.js annotate <jobId> --clearance none|must-obtain|active-required`.

The bare word "clearance" is not a trigger on purpose, because finance and
retail use it too ("trade clearance", "clearance sale"). The filter requires a
security context.

## Clearance ladder (read the posting's clearance line)

| The posting says | Decision | annotate |
|---|---|---|
| Nothing about clearance | ✅ fine | `none` |
| "Must obtain / able to obtain", nothing required on day one | 🟡 eligible but low odds (the employer must sponsor it). Shortlist and rank lower. | `must-obtain` |
| Public Trust "must be able to obtain" | 🟡 same as above; usually easier than Secret | `must-obtain` |
| Active Secret / Top Secret / TS/SCI / polygraph required on day one, or "at time of hire" | ❌ skip | `active-required` |
| Active clearance "preferred" | ✅/🟡 not required; note it in the fit note | `none` or `must-obtain` |
| Source is ClearanceJobs.com | strongly, not absolutely, suggests active. Read the line before deciding. | per the line |

## Known failure modes
- A search for "Software Engineer" within 25 miles of Baltimore returns mostly
  Annapolis Junction / Fort Meade defense roles (ACTIVE / CORRIDOR). Clean roles
  are a handful per page, so expect most results to be screened out.
- `GOOD_EMP` excludes "Applied Physics" (Johns Hopkins APL is largely cleared work).
