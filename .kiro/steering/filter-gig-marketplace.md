---
inclusion: auto
name: Filter - gig marketplace
description: How to use and read the opt-in gig-marketplace screening filter (scripts/filters/gig-marketplace.js, run by screen_jobs.js), which flags freelance and task-marketplace listings from denylisted or mill-style sources, and how to maintain its denylist and mill phrases. Load when an applicant's profile.search.filters includes "gig-marketplace", or when judging a freelance or task-marketplace posting.
---
# Filter: gig marketplace

Screens for freelance and task-marketplace listings: work obtained by bidding
on projects, claiming tasks, or signing up as an independent provider, and
lead-generation listings from marketplaces. Enable it with
`profile.search.filters: ['gig-marketplace']`. It is independent of
`ai-training-gig` and `recruiter-spam`; enable each one separately.

## Running it

`node scripts/screen_jobs.js --skip`, as for every filter. It scans the saved
posting text (title first), or only the card text when no posting text is
saved, and stores `job.screen['gig-marketplace'] = { verdict, evidence, hash }`.

| Verdict | Meaning | `--skip` |
|---|---|---|
| `clear` | the full posting text was scanned and nothing matched | keep |
| `flagged` | the employer is denylisted, or the text has strong mill wording and no clear pay structure | marked `skipped` |
| `unverified` | not confirmed clear, see below | keep: read the posting |

**Flagging rule.** A job is `flagged` only for (1) a denylisted employer
(rule `denylisted-company`, quoting the job's `company`) or (2) strong mill
wording such as "pay per task", "expert opportunity" or "unlimited earning
potential" with no clear pay structure (rule `strong-mill-wording`). Nothing
else flags.

`evidence` is a list of `{ quote, rule }` entries, plus `field: 'company'` for
the denylist rule. Each `quote` is an exact substring of the scanned text (or of
`company`), including any backslash from markdown-escaped hyphens. Rules:
`denylisted-company`, `strong-mill-wording` (both can flag),
`gig-marketplace-wording` (bidding on projects/tasks/jobs, claiming tasks,
signing up as an independent provider or freelancer, "freelance marketplace"),
`clear-pay-structure` (an amount with a unit such as "$25/hr"). The last two
only ever give `unverified`.

## Judging `unverified`

`unverified` means a human must read the posting:
- **Gig wording** (`gig-marketplace-wording`): check whether the employer is
  a real company hiring for a defined role, or a marketplace that only
  collects sign-ups. Keep real ones; skip the rest with
  `jobs.js set <jobId> skipped`.
- **Mill wording with a clear pay structure**: stated pay lowers the odds of
  a mill, but read the terms.
- **Card only or truncated text, nothing matched** (empty evidence): fetch the
  full posting (`pw.js read`) and re-run the filter. A card alone is never `clear`.

**A gig posting from an identifiable employer is never skipped
automatically.** Wording about gig, freelance, contract, per-task or on-demand
work alone does not flag; only the two rules above do.

## Options: allowCompanies / denyCompanies

Per applicant, in `profile.search.filterOptions['gig-marketplace']`:

```js
filterOptions: {
  'gig-marketplace': {
    allowCompanies: ['Twine'],           // never denylisted for this filter
    denyCompanies: ['Some Marketplace'], // extra denylisted employers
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
`gig-marketplace`, a `denyCompanies` list and a `millPhrases` list. It is shared
with the other two gig filters and is read on the first classification, so a
broken file affects only applicants who enable one of them.

- **Add a denylisted company:** append the plain employer name to
  `denyCompanies` (case and a trailing Inc/LLC/Ltd/Corp do not matter).
- **Add a mill phrase:** append a regular-expression source string to
  `millPhrases` (a JSON string, so write `\\s` for `\s`). Write the gap between
  words as a plain space; it matches a space, a hyphen, a markdown-escaped
  hyphen `\-` and a non-breaking space. Matching is case-insensitive. Use
  only strong, unambiguous mill wording: anything here flags a job outright.
  Gig-wording patterns that only give `unverified` are in the filter module.
- Entries must be plain strings. A bad regex or a missing section makes the
  filter throw an error naming the file and the entry.
- Run `npm test` afterward.

## Not this filter's job

`profile.search.employment` stays the authority for employment types
(contract, temporary, part-time) and `profile.search.avoid` for avoided
employers. This filter reads neither, and employment-type words alone never
match.
