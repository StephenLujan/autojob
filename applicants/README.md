# applicants/

One folder per job seeker. Everything here is gitignored except `_template/` and
this file.

```
applicants/
  _template/          tracked: copied by `node scripts/applicant.js new <id>`
  .active             which applicant scripts act on (written by `applicant.js use`)
  <id>/
    profile.js        identity, work history, standing answers, commute rule, policies
    notes.md          experience ground truth and the applicant's standing decisions
    private.js        identity fragments some portals demand (optional, sensitive)
    .env              ATS username/password, optional own Maps key
    <Resume>.pdf      the file uploaded to applications
    resume_text.txt   text extracted from the resume (scripts/extract_resume.js)
    chrome-profile/   their dedicated Chrome profile with live logins
    screenshots/      pw.js screenshots
    jobs/             jobs.json, apply_log.json, shortlist-YYYY-MM-DD.md
    archive/          optional: notes carried over from an earlier job-search setup
```

To set someone up, ask Kiro: "set up a new applicant from this resume". The
steps are in `.kiro/steering/applicant-setup.md`.
