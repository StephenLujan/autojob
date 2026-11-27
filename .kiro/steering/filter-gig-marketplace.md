---
inclusion: manual
name: Filter - gig marketplace
description: Maintaining the gig-marketplace screening filter (scripts/filters/gig-marketplace.js). Load when changing or debugging that filter; sessions read the screen_jobs.js output.
---
# Filter: gig marketplace

For maintainers. Sessions read the `screen_jobs.js` output, which prints this
filter's verdict counts and its `hints`. The verdicts, evidence, options and data
file it shares with the other gig filters are in `filters-gig-common.md`.

Screens for freelance and task-marketplace listings: work obtained by bidding
on projects, claiming tasks, or signing up as an independent provider, and
lead-generation listings from marketplaces. Enable it with
`profile.search.filters: ['gig-marketplace']`.

- **Strong mill wording** (flags): e.g. "pay per task", "expert opportunity" or
  "unlimited earning potential", with no clear pay structure.
- **`gig-marketplace-wording`** (unverified only): bidding on
  projects/tasks/jobs, claiming tasks, signing up as an independent provider or
  freelancer, "freelance marketplace". The patterns are in the module, not the
  data file. A person reading such a posting checks whether the employer is a
  real company hiring for a defined role, or a marketplace that only collects
  sign-ups.
- Data file key: `gig-marketplace`. Example options:
  `allowCompanies: ['Twine']`, `denyCompanies: ['Some Marketplace']`.
- Contract, temporary and part-time are not gig wording here; they stay under
  `profile.search.employment`.
