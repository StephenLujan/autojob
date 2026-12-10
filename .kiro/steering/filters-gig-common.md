---
inclusion: manual
name: Gig filters - shared rules
description: What the three gig-type screening filters (ai-training-gig, gig-marketplace, recruiter-spam) share. Load when changing or debugging one of them.
---
# Gig filters: shared rules

For maintainers of `ai-training-gig`, `gig-marketplace` and `recruiter-spam`
(`scripts/filters/<id>.js`, built on `scripts/lib/gig-data.js`). Sessions don't
read this: `screen_jobs.js` prints each filter's verdict counts and its `hints`
(in the module). Each filter's own `filter-<id>.md` has what is specific to it.
The three are independent; an applicant enables each one separately in
`profile.search.filters`.

## Running them

`node scripts/screen_jobs.js --skip`, as for every filter. It scans the saved
posting text (title first), or only the card text when no posting text is
saved, and stores `job.screen['<id>'] = { verdict, evidence, hash }`.

| Verdict | Meaning | `--skip` |
|---|---|---|
| `clear` | the full posting text was scanned and nothing matched | keep |
| `flagged` | the employer is denylisted, or the text has strong mill wording and no clear pay structure | marked `skipped` when flagged on card or feed text; on saved page text it stays `new` for a person to check the quote |
| `unverified` | not confirmed clear: the filter's own wording rule matched, mill wording came with a clear pay structure, or only card or truncated text was scanned | keep: read the posting |

**Flagging rule.** A job is `flagged` only for (1) a denylisted employer
(rule `denylisted-company`, quoting the job's `company`) or (2) strong mill
wording with no clear pay structure (rule `strong-mill-wording`). Nothing else
flags. **A posting from an identifiable employer is never skipped
automatically** for gig, freelance, per-task, contract or talent-pool wording.

## Evidence

`evidence` is a list of `{ quote, rule }` entries, plus `field: 'company'` for
the denylist rule. Each `quote` is an exact substring of the scanned text (or of
`company`), including any backslash from markdown-escaped hyphens. Shared rules:
`denylisted-company`, `strong-mill-wording` (both can flag) and
`clear-pay-structure` (an amount with a unit such as "$25/hr"). Each filter adds
one wording rule, `<id>-wording`, which only ever gives `unverified`, like
`clear-pay-structure`.

Unverified with empty evidence means card-only or truncated text and nothing
matched: fetch the full posting (`pw.js read`) and re-run the filter. A card
alone is never `clear`. Mill wording next to a clear pay structure lowers the
odds of a mill, but someone still reads the terms.

## Options: allowCompanies / denyCompanies

Per applicant, in `profile.search.filterOptions['<id>']`:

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

`scripts/filters/data/gig-companies.json` holds, under each filter's id, a
`denyCompanies` list and a `millPhrases` list. It is read on the first
classification, so a broken file affects only applicants who enable one of the
three.

- **Add a denylisted company:** append the plain employer name to
  `denyCompanies` (case and a trailing Inc/LLC/Ltd/Corp do not matter).
- **Add a mill phrase:** append a regular-expression source string to
  `millPhrases` (a JSON string, so write `\\s` for `\s`). Write the gap between
  words as a plain space; it matches a space, a hyphen, a markdown-escaped
  hyphen `\-` and a non-breaking space. Matching is case-insensitive. Use
  only strong, unambiguous mill wording: anything here flags a job outright.
  Wording patterns that only give `unverified` are in the filter module.
- Entries must be plain strings. A bad regex or a missing section makes the
  filter throw an error naming the file and the entry.
- Run `npm test` afterward.

## Not these filters' job

`profile.search.employment` stays the authority for employment types
(contract, temporary, part-time) and `profile.search.avoid` for avoided
employers. The gig filters read neither, and employment-type words alone never
match.
