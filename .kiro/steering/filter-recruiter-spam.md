---
inclusion: manual
name: Filter - recruiter spam
description: Maintaining the recruiter-spam screening filter (scripts/filters/recruiter-spam.js). Load when changing or debugging that filter; sessions read the screen_jobs.js output.
---
# Filter: recruiter spam

For maintainers. Sessions read the `screen_jobs.js` output, which prints this
filter's verdict counts and its `hints`. The verdicts, evidence, options and data
file it shares with the other gig filters are in `filters-gig-common.md`.

Screens for mass-recruiting postings that do not describe a real opening:
talent pools, future-openings lists, general resume collections and "no
specific role" listings. Enable it with
`profile.search.filters: ['recruiter-spam']`.

- **Strong mill wording** (flags): e.g. "LINE / Telegram" contact lines or "no
  interview, start today", with no clear pay structure. The default denylist for
  this filter is empty.
- **`recruiter-spam-wording`** (unverified only): talent pool, future openings,
  general resume or application collection, "no specific role". Many real
  employers run a talent community next to real openings, so a person reading
  such a posting looks for a specific title, duties, location and requirements.
- Data file key: `recruiter-spam`. Never add talent-pool, future-openings or
  resume-collection wording to its `millPhrases`; it must stay `unverified`.
  Example options: `allowCompanies: ['Acme Staffing']`,
  `denyCompanies: ['Resume Farm Inc']`.
