---
inclusion: manual
---
# Unknown ATS

The filling rules in `job-application.md` apply here too.

Jobs from the `ashby` feed board (`board-employer-feeds.md`) have `ats.type` `Ashby` and no playbook of their own; use this file, starting at `ats.url`.

**An unfamiliar site.** When `jobs.js set ... --ats-url` printed a `check`, the site
is on no known ATS domain. Before typing identity data, confirm with the applicant
that it is the employer's real application site, then run
`node scripts/jobs.js annotate <jobId> --site-confirmed yes`. Until then
`pw.js fillPrivate` refuses with stop `unfamiliar-site`.

1. Use the generic driving loop. Map fields from the profile, upload the resume,
   and advance page by page.
2. Fill what maps confidently. Surface anything ambiguous to the user rather than
   clicking through.
3. When done (or stuck), **create `.kiro/steering/ats-<id>.md`** for the system
   (starting with `inclusion: manual` front-matter): the URL pattern, steps,
   quirks, and what worked, dated. Then add its URL pattern to
   `scripts/lib/ats.js`, so `jobs.js set --ats-url` names the new file next time.
   These files grow from real applications. Common systems not documented yet:
   Taleo/Oracle, SuccessFactors, UKG, Dayforce, Paradox ("Olivia" chat apply).
