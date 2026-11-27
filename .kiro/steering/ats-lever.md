---
inclusion: manual
---
# Lever (`jobs.lever.co/<employer>`): CAPTCHA on Submit

The filling rules in `job-application.md` apply here too.

Jobs from the `lever` feed board (`board-employer-feeds.md`) arrive here with `ats.type` `Lever`; start at `ats.url`.

- **Form:** a single page. Resume upload autofills name, email, phone and
  location; then custom question cards, then EEO selects, then Submit
  (`#btn-submit`).
- **hCaptcha** stays invisible until Submit, then a challenge appears. Do STEP 4
  of `job-application.md` and run `pw.js submit <jobId> --css "#btn-submit"`; it
  stops with `captcha`, and the applicant solves it and clicks Submit themselves
  ("CAPTCHA on Submit").
- **Each FAILED Submit strips the uploaded resume.** Re-upload it and verify it's
  attached before retrying.
- **Broken-posting failure:** Submit sometimes returns HTTP 400 "error verifying
  your application" even with the CAPTCHA solved.
  1. If that happens 2–3 times, have the applicant try in a normal browser.
  2. If it fails for them too, the employer's posting is broken. Run
     `jobs.js set <jobId> failed-abandoned --note "Lever captcha verification broken (HTTP 400)"`
     and move on.
