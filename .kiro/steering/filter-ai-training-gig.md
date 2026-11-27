---
inclusion: auto
name: Filter - AI-training gig
description: How to use and read the opt-in AI-training gig screening filter (scripts/filters/ai-training-gig.js, run by screen_jobs.js), which flags AI-training and data-annotation gig mills, and how to maintain its denylist and mill phrases. Load when an applicant's profile.search.filters includes "ai-training-gig", or when judging an AI-training or data-annotation gig posting.
---
# Filter: AI-training gig

Screens for task-based AI-training, data-annotation, model-evaluation and
prompt-writing listings from gig mills that are not real jobs. A salaried
"machine learning engineer" role matches nothing. Enable it with
`profile.search.filters: ['ai-training-gig']`. It is independent of
`gig-marketplace` and `recruiter-spam`; enable each one separately.

## Running it

`node scripts/screen_jobs.js --skip`, as for every filter. It scans the saved
posting text (title first), or only the card text when no posting text is
saved, and stores `job.screen['ai-training-gig'] = { verdict, evidence, hash }`.

| Verdict | Meaning | `--skip` |
|---|---|---|
| `clear` | the full posting text was scanned and nothing matched | keep |
| `flagged` | the employer is denylisted, or the text has strong mill wording and no clear pay structure | marked `skipped` |
| `unverified` | not confirmed clear, see below | keep: read the posting |

**Flagging rule.** A job is `flagged` only for (1) a denylisted employer
(rule `denylisted-company`, quoting the job's `company`) or (2) strong mill
wording such as "unlimited earning potential" or "no interview, start today"
with no clear pay structure (rule `strong-mill-wording`). Nothing else flags.

`evidence` is a list of `{ quote, rule }` entries, plus `field: 'company'` for
the denylist rule. Each `quote` is an exact substring of the scanned text (or of
`company`), including any backslash from markdown-escaped hyphens. Rules:
`denylisted-company`, `strong-mill-wording` (both can flag),
`ai-training-gig-wording` (AI-training/annotation work "per task", "per
project" or "per item"), `clear-pay-structure` (an amount with a unit such as
"$25/hr"). The last two only ever give `unverified`.

## Judging `unverified`

`unverified` means a human must read the posting:
- **Gig wording** (`ai-training-gig-wording`): per-task AI work. Check the
  employer, whether it is a real company with a named role and a stated rate,
  and whether this is the work the applicant wants. Keep it if so, or skip it
  with `jobs.js set <jobId> skipped` if not.
- **Mill wording with a clear pay structure**: the stated pay lowers the
  odds it is a mill, but read the terms.
- **Card only or truncated text, nothing matched** (empty evidence): fetch the
  full posting (`pw.js read`) and re-run the filter. A card alone is never `clear`.

**A gig posting from an identifiable employer is never skipped
automatically.** Wording about gig, freelance, per-task or contract work alone
does not flag; only the two rules above do.

## Options: allowCompanies / denyCompanies

Per applicant, in `profile.search.filterOptions['ai-training-gig']`:

```js
filterOptions: {
  'ai-training-gig': {
    allowCompanies: ['Acme Robotics'],   // never denylisted for this filter
    denyCompanies: ['Some Mill LLC'],    // extra denylisted employers
  },
},
```

Names compare case-insensitively after trimming whitespace and removing
punctuation and Inc, LLC, Ltd, Corp. An employer in both lists is allowed.
`allowCompanies` changes only the denylist rule: strong mill wording still
flags. `node scripts/applicant.js show` reports unknown filter ids, unknown
option keys and non-list values under `problems`.

## Data file

`scripts/filters/data/gig-companies.json` holds, under the key `ai-training-gig`,
a `denyCompanies` list and a `millPhrases` list. It is shared with the other two
gig filters and is read on the first classification, so a broken file affects
only applicants who enable one of them.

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
employers. This filter reads neither.
