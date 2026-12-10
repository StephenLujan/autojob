---
inclusion: manual
name: Filter - security clearance
description: Maintaining the clearance screening filter (scripts/filters/clearance.js). Load when changing or debugging that filter; sessions read the screen_jobs.js output.
---
# Filter: security clearance

For maintainers. Sessions read the `screen_jobs.js` output, which prints this
filter's verdict counts and its `hints`, and judge the posting with the
clearance ladder in `job-search.md` step 6.

For applicants with NO active security clearance (US citizens who could obtain
one) searching where many jobs require one, such as the DC–Baltimore corridor
around Fort Meade, NSA and BWI. Enable it with
`profile.search.filters: ['clearance']`.

## Running it

`node scripts/screen_jobs.js --skip`, after each `extractJobs` batch or once
before triage. It scans the job's saved posting text when present, otherwise
only the card text (`cardText`), and stores `job.screen.clearance =
{ verdict, evidence, hash }`.

| Verdict | Meaning | `--skip` |
|---|---|---|
| `clear` | the full posting text was scanned and no clearance language was found | keep |
| `flagged` | active or day-one clearance required ("active secret", "TS/SCI", "at time of hire", "required to start", ...) | marked `skipped` when flagged on card or feed text; on saved page text it stays `new` for a person to check the quote |
| `unverified` | not confirmed clear, see below | keep: read the posting |

`evidence` is a list of `{ quote, rule }` entries (plus `field` when the
quote came from a job field). Each `quote` is an exact substring of the
scanned text, or the job's `source` / `location` value. Rules:
`active-or-day-one-clearance` (flagged), `able-to-obtain-clearance`,
`clearance-language`, `corridor-or-cj-source` (all unverified).

`unverified` is returned when:
- the text has "able to obtain" language, or other clearance language that
  is not clearly active or day-one (evidence quotes it);
- the source is ClearanceJobs, or the location is in the defense corridor
  (Fort Meade, Annapolis Junction, Hanover, Linthicum, Chantilly, ...). These
  are no longer skipped automatically, since the posting may say otherwise;
- only card text was scanned (`cardOnly`) or the text was truncated, and
  nothing matched. Evidence is empty. A card alone can never give `clear`.

**`clear` is only as good as the text scanned.** Fetch the posting text
before relying on it; a card-only result stays `unverified`. Regexes miss new
phrasings, so sessions still read the clearance line in the posting before
shortlisting (the ladder in `job-search.md` step 6), then record it with
`jobs.js annotate <jobId> --clearance none|must-obtain|active-required`.

The bare word "clearance" is not a trigger on purpose, because finance and
retail use it too ("trade clearance", "clearance sale"). The filter requires a
security context.

## Known failure modes
- A search for "Software Engineer" within 25 miles of Baltimore returns mostly
  Annapolis Junction / Fort Meade defense roles (`flagged` / `unverified`). Clean roles
  are a handful per page, so expect most results to be screened out.
