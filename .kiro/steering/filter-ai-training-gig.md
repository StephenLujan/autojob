---
inclusion: manual
name: Filter - AI-training gig
description: Maintaining the ai-training-gig screening filter (scripts/filters/ai-training-gig.js). Load when changing or debugging that filter; sessions read the screen_jobs.js output.
---
# Filter: AI-training gig

For maintainers. Sessions read the `screen_jobs.js` output, which prints this
filter's verdict counts and its `hints`. The verdicts, evidence, options and data
file it shares with the other gig filters are in `filters-gig-common.md`.

Screens for task-based AI-training, data-annotation, model-evaluation and
prompt-writing listings from gig mills that are not real jobs. A salaried
"machine learning engineer" role matches nothing. Enable it with
`profile.search.filters: ['ai-training-gig']`.

- **Strong mill wording** (flags): e.g. "unlimited earning potential" or "no
  interview, start today", with no clear pay structure.
- **`ai-training-gig-wording`** (unverified only): AI-training or annotation
  work "per task", "per project" or "per item". The pattern is in the module. A
  person reading such a posting checks the employer, whether it is a real
  company with a named role and a stated rate, and whether this is the work the
  applicant wants.
- Data file key: `ai-training-gig`. Example options:
  `allowCompanies: ['Acme Robotics']`, `denyCompanies: ['Some Mill LLC']`.
