---
inclusion: auto
name: Filter - recruiter spam
description: How to use and read the opt-in recruiter-spam screening filter (scripts/filters/recruiter-spam.js, run by screen_jobs.js), which flags mass-recruiting and talent-pool postings that describe no real opening, and how to maintain its denylist and mill phrases. Load when an applicant's profile.search.filters includes "recruiter-spam", or when judging a talent-pool or resume-collection posting.
---
# Filter: recruiter spam

Screens for mass-recruiting postings that do not describe a real opening:
talent pools, future-openings lists, general resume collections and "no
specific role" listings. Enable it with
`profile.search.filters: ['recruiter-spam']`. It is independent of
`ai-training-gig` and `gig-marketplace`; enable each one separately.

## Running it

`node scripts/screen_jobs.js --skip`, as for every filter. It scans the saved
posting text (title first), or only the card text when no posting text is
saved, and stores `job.screen['recruiter-spam'] = { verdict, evidence, hash }`.

| Verdict | Meaning | `--skip` |
|---|---|---|
| `clear` | the full posting text was scanned and nothing matched | keep |
| `flagged` | the employer is denylisted, or the text has strong mill wording and no clear pay structure | marked `skipped` |
| `unverified` | not confirmed clear, see below | keep: read the posting |

**Flagging rule.** A job is `flagged` only for (1) a denylisted employer
(rule `denylisted-company`, quoting the job's `company`) or (2) strong mill
wording such as "LINE / Telegram" contact lines or "no interview, start today"
with no clear pay structure (rule `strong-mill-wording`). Talent-pool,
future-openings and resume-collection wording never flags by itself, and the
default denylist for this filter is empty.

`evidence` is a list of `{ quote, rule }` entries, plus `field: 'company'` for
the denylist rule. Each `quote` is an exact substring of the scanned text (or of
`company`), including any backslash from markdown-escaped hyphens. Rules:
`denylisted-company`, `strong-mill-wording` (both can flag),
`recruiter-spam-wording` (talent pool, future openings, general resume or
application collection, "no specific role"), `clear-pay-structure` (an amount
with a unit such as "$25/hr"). The last two only ever give `unverified`.

## Judging `unverified`

`unverified` means a human must read the posting:
- **Talent-pool wording** (`recruiter-spam-wording`): many real employers run
  a talent community next to real openings. Look for a specific title,
  duties, location and requirements. If the posting names a real role, keep
  it. If it only collects resumes, skip it with `jobs.js set <jobId> skipped`.
- **Mill wording with a clear pay structure**: stated pay lowers the odds of
  a mill, but read the terms.
- **Card only or truncated text, nothing matched** (empty evidence): fetch the
  full posting (`pw.js read`) and re-run the filter. A card alone is never `clear`.

**A posting from an identifiable employer is never skipped automatically
for gig or talent-pool wording.** Only the two rules above flag.

## Options: allowCompanies / denyCompanies

Per applicant, in `profile.search.filterOptions['recruiter-spam']`:

```js
filterOptions: {
  'recruiter-spam': {
    allowCompanies: ['Acme Staffing'],   // never denylisted for this filter
    denyCompanies: ['Resume Farm Inc'],  // extra denylisted employers
  },
},
```

Names compare case-insensitively after trimming whitespace and removing
punctuation and Inc, LLC, Ltd, Corp. An employer in both lists is allowed.
`allowCompanies` changes only the denylist rule: strong mill wording still
flags. `node scripts/applicant.js show` reports unknown filter ids, unknown
option keys and non-list values under `problems`.

## Data file

`scripts/filters/data/gig-companies.json` holds, under the key
`recruiter-spam`, a `denyCompanies` list and a `millPhrases` list. It is shared
with the other two gig filters and is read on the first classification, so a
broken file affects only applicants who enable one of them.

- **Add a denylisted company:** append the plain employer name to
  `denyCompanies` (case and a trailing Inc/LLC/Ltd/Corp do not matter).
- **Add a mill phrase:** append a regular-expression source string to
  `millPhrases` (a JSON string, so write `\\s` for `\s`). Write the gap between
  words as a plain space; it matches a space, a hyphen, a markdown-escaped
  hyphen `\-` and a non-breaking space. Matching is case-insensitive. Use
  only strong, unambiguous mill wording: anything here flags a job outright.
  Do not add talent-pool, future-openings or resume-collection wording; it
  must stay `unverified`.
- Entries must be plain strings. A bad regex or a missing section makes the
  filter throw an error naming the file and the entry.
- Run `npm test` afterward.

## Not this filter's job

`profile.search.avoid` stays the authority for employers the applicant avoids,
and `profile.search.employment` for employment types. This filter reads neither.
