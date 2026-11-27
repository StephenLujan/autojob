---
inclusion: manual
---
# Greenhouse (`job-boards.greenhouse.io`, embedded `?gh_jid=`): easy

The filling rules in `job-application.md` apply here too.

Jobs from the `greenhouse` feed board (`board-employer-feeds.md`) arrive here with `ats.type` `Greenhouse`; start at `ats.url`.

- No account or login. A single page: resume upload, contact, location,
  country, LinkedIn, custom questions, voluntary self-ID, Submit.
- Often embedded in the employer's careers page
  (`job-boards.greenhouse.io/embed/job_app?for=<employer>&token=<id>`). Work in
  that page, or open the embed URL directly.
- An invisible reCAPTCHA usually passes on Submit with no challenge.
- Self-ID layouts vary: separate Gender / Hispanic-Latino / Veteran fields, often
  no standalone race field. See F5.
- Clearance questions: no profile field holds a clearance answer. Ask the
  applicant, save the answer to `answers.other` worded as the question (rule
  F9), then reuse it word for word.
- Success: "Thank you for applying" or similar.
