---
inclusion: manual
---
# JobAps (`jobapscloud.com`, e.g. Maryland state jobs)

The filling rules in `job-application.md` apply here too.

Notes from one application (2026-10):
- **Account creation** asks for identity fragments (date of birth, last 4 of
  SSN, surname at birth). These come from `private.js`; ask the applicant before
  using them the first time.
- **Passwords are capped at 10 characters**, so the shared ATS password may not
  fit. Use a site-specific `ATS_PASSWORD_JOBAPS_<STATE>` in the applicant `.env`.
- **Final submit** fires a `confirm()`. After the review and approval (STEP 4 of
  `job-application.md`), run `pw.js submit <jobId> --css "<submit css>" --accept-dialogs`;
  it accepts the `confirm()` dialog.
