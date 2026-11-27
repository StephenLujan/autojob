---
inclusion: auto
name: ATS playbooks (Workday, iCIMS, Lever, Phenom, Eightfold, Greenhouse, Talemetry, Paylocity, SmartRecruiters, Pinpoint, JobAps)
description: Per-employer-application-system quirks and procedures for filling job applications with pw.js - Workday, iCIMS, Lever, Phenom, Eightfold, Greenhouse, Talemetry (ttcportals), Paylocity, SmartRecruiters, Pinpoint, Maryland JobAps, and what to do on an unknown ATS. Job boards' own apply forms are in board-<id>.md. Load when an application reaches an employer's application site; read only the section that matches.
---
# ATS playbooks

Identify the system by URL, then read ONLY that section. The filling rules in
`job-application.md` apply on every system.

A job board's own apply form (Indeed Easy Apply and similar) is covered in that
board's `board-<id>.md`, not here.

| URL contains | ATS | Section |
|---|---|---|
| `*.myworkdayjobs.com`, `*.wd1/wd5…` | Workday | A |
| `careers-<employer>.icims.com`, `*.icims.com` | iCIMS | B |
| `jobs.lever.co/` | Lever | C |
| `careers.<employer>.com` / `jobs.<employer>.com` with Phenom front end | Phenom | D |
| `hiring.<employer>.edu`, `*.eightfold.ai` | Eightfold | E |
| `jobapscloud.com` | JobAps (government) | F |
| `job-boards.greenhouse.io`, `boards.greenhouse.io`, `?gh_jid=` | Greenhouse | G |
| `*.ttcportals.com`, `apply.talemetry.com` | Talemetry | H |
| `recruiting.paylocity.com` | Paylocity | I |
| `jobs.smartrecruiters.com`, `careers.smartrecruiters.com` | SmartRecruiters | J |
| `*.pinpointhq.com` | Pinpoint | K |
| anything else | unknown | L |

Difficulty, easiest first: Greenhouse, Phenom, Pinpoint, Eightfold (warm),
SmartRecruiters, Talemetry, Lever, Paylocity, iCIMS, Workday.

**Applied there before?** Some applicants have an archive of past
applications in `applicants/<id>/archive/`. Search it for the employer or ATS
name; the notes often hold the exact quirks of that employer's form.

**Cookie banners** (OneTrust and similar) can cover the Apply button or form.
Accept or close them first.

## A. Workday (`*.myworkdayjobs.com`): hardest, expect cleanup

- **Accounts are per employer tenant.** Sign in with the ATS credentials; if
  that fails, Create Account with the same credentials. An email-verification
  link often follows: hard stop for the applicant to click it.
- **Steps:** Autofill with Resume → My Information → My Experience →
  Application Questions (often 2 pages) → Voluntary Disclosures → (Self
  Identify) → Review. "Save and Continue" advances, and required-field
  validation fires on that click.
- **"Use My Last Application"** appears on a second application at the same
  tenant. It carries over the early steps; question answers may still need
  re-entering.
- **The resume parser garbles work history.** Expect extra blocks, a bogus
  employer, misaligned titles, and blank required fields. Fix:
  1. Delete bogus or duplicate blocks with each block's trash icon, working
     bottom-up.
  2. Set each remaining block's Job Title, Company and dates from
     `profile.workHistory`. Every block needs Title + Company to validate.
  3. Don't polish the mangled role descriptions; the attached PDF carries the
     real text.

  This cleanup is expected; do it without stopping.
- **Dropdowns** are custom button + listbox widgets: `comboPickReal` or
  `clickSelector` to open, then click the option. A few are real `<select>`s;
  use `selectOption` for those.
- **"How did you hear"** is a hierarchical picker. Open the job-board group,
  then the leaf that names the real source (the board the job came from) or the
  nearest job-board leaf.
- **Application questions:** answer from `profile.answers`; ask for anything not
  there, then save it (rule F9). Typical ones: worked here before, relatives at
  the company, non-compete, government employment, sponsorship, 18+.
  Sponsorship and work-authorization answers: F3 in `job-application.md` governs.
- **Honeypots:** leave oddly named or hidden fields such as `beecatcher` blank.
- **"Something went wrong" on save:** the session may have dropped. Sign in
  again; if needed, use "Use My Last Application" and re-enter the question
  answers.

## B. iCIMS (`careers-<employer>.icims.com`): hard the first time, easy after

- **The whole flow is inside an IFRAME.** Run `scan` on the top page; its `frames`
  list shows the iCIMS frame URL. Add `--frame "icims.com"` (or another part of
  that URL) to every action, e.g.
  `node scripts/pw.js scan --frame "icims.com"`.
- **Steps:** Candidate Profile → Candidate Questions → EEO → Job-Specific
  Questions.
- **First time (new account):**
  - "Submit Profile" is gated by hCaptcha, a hard stop.
  - The token expires in about 2 minutes, and a slow or failed Submit Profile
    WIPES the whole Candidate Profile: resume flag cleared, text blanked, State
    reset.
  - So fill fast, have the applicant ready to solve it, and expect to refill once.
  - Later steps have no CAPTCHA.
- **Country, State and SMS-consent dropdowns** populate only on a REAL mouse
  click. Use `comboPickReal "<css>" "<option>" --frame "icims.com"`. The `<select>`
  underneath is empty until the widget opens; don't set it directly. If it still
  won't populate, ask the applicant to pick those 3 fields by hand.
- **Returning candidate, signed out** (Navitus/Lumicera, 2026-11-25): Apply first
  asks for Email + Phone, plus a Country Code widget (`comboPickReal "#dropdown"
  "United States"`). Next then raised an hCaptcha challenge: a hand-over to the
  applicant. After that you land on the iCIMS dashboard, not the job. Open
  `/jobs/<id>/<slug>/candidate?from=login` to continue the application.
- **Some question dropdowns are real `<select>`s** behind the widget (e.g.
  Navitus Q18/Q80). `selectOption "<select id>" "<option text>"` sets them. Read
  the full option list first: these questions often have several
  near-identical options.
- **Warm re-apply** (an account already exists at this employer) is smooth:
  - The profile is prefilled and there's NO hCaptcha (the button reads "Update
    Profile").
  - Earlier answers carry over, and it jumps to the job-specific step.
  - More jobs there: `careers-<emp>.icims.com/jobs/search?searchKeyword=<title>`.
    The apply URL pattern is `/jobs/<id>/<slug>/candidate?from=login`.

## C. Lever (`jobs.lever.co/<employer>`): CAPTCHA on Submit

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

## D. Phenom (`careers.<employer>.com`): easy

- No login wall and no manual CAPTCHA (an invisible reCAPTCHA passes on Submit).
- **Steps:** Personal Information → Work & Education → Job-Specific Questions →
  Voluntary (EEO) → Review → Submit. Each step's Next button is usually `#next`.
- **"Upload Resume"** fires an `alert()` ("You have Uploaded Resume
  Successfully"). `pw.js` accepts alerts automatically and lists them under
  `dialogs`.
- **Employer-specific direct apply URL.** Some Phenom employers let you skip the
  job page. Franklin Templeton:
  `https://careers.franklintempleton.com/us/en/apply?jobSeqNo=FTGFTMUS<req>EXTERNALENUS`
  (no login, no CAPTCHA; accept the OneTrust cookie banner first).
- **Fields the parse leaves blank:** it fills name, email, phone, city and zip,
  but often leaves address line 1, State, Phone Device Type and "How Did You
  Hear" blank. Set them.
  - State, device and source are real `<select>`s: use
    `selectOption "<label>" "<option>"`.
  - When a selector is needed, quote attribute values: their names contain dots
    (`select[name="a.b"]`).
- **Work history** parses into several blocks; a blank required Job Title is
  common, so set it from the profile.
- **Education blocks:** "+ Add Education" adds a block, and its "-" button can
  delete the WRONG block. After removing one, re-check which block survived.
- **Bounced back to the job page mid-flow** (draft lost): re-enter at
  `…/apply?...&step=1&stepname=personalInformation`, re-upload the resume, and
  refill.

## E. Eightfold (`hiring.<employer>.edu`, `*.eightfold.ai`): easy when warm

- Free-text answers cap at 599 characters, and the error shows only on submit.
  Keep drafts under ~500.
- A warm session (a prior application at this employer) prefills nearly
  everything. Only requisition-specific questions (degree, years, proficiency,
  salary) come up blank. Verify with a screenshot and set only the blanks.
- Some employers disclose that AI reviews the application while a human
  decides. Acknowledge if asked; it's not a blocker.

## F. JobAps (`jobapscloud.com`, e.g. Maryland state jobs)

Notes from one application (2026-10):
- **Account creation** asks for identity fragments (date of birth, last 4 of
  SSN, surname at birth). These come from `private.js`; ask the applicant before
  using them the first time.
- **Passwords are capped at 10 characters**, so the shared ATS password may not
  fit. Use a site-specific `ATS_PASSWORD_JOBAPS_<STATE>` in the applicant `.env`.
- **Final submit** fires a `confirm()`. After the review and approval (STEP 4 of
  `job-application.md`), run `pw.js submit <jobId> --css "<submit css>" --accept-dialogs`;
  it accepts the `confirm()` dialog.

## G. Greenhouse (`job-boards.greenhouse.io`, embedded `?gh_jid=`): easy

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

## H. Talemetry (`*.ttcportals.com` → `apply.talemetry.com`): medium

Notes from CareFirst, 2026-10:
- **8 steps:** Terms → Resume upload → Contact → Work History → Education →
  Questions → Disability self-ID → Veterans self-ID → Final (gender). There is
  no race/ethnicity field.
- **The parser is mostly clean.** Fix blocks marked "Requires Attention", e.g.
  freelance roles with a blank Company or Title; set them from
  `profile.workHistory`. Year-only dates take Jan for the start and Dec for the
  end month.
- **Street address often comes in blank.** Fill it.
- **Step 4 may ask you to promise not to use AI assistants.** That is filling
  rule F10: stop and ask the applicant.
- No signature and no CAPTCHA. Success: "Thank You for Applying".

## I. Paylocity (`recruiting.paylocity.com`): medium to heavy

- No account (public apply).
- **A simple posting has 3 steps:** Info → screening Yes/No → Review.
  - The resume parse is usually clean, but First/Last/Email/Mobile can come in
    blank. Set them.
  - Skills chips are auto-added. Desired salary is a number.
  - "How did you hear" is a custom widget. An Education entry is often
    required: a high-school entry is accurate when there's no degree dropdown
    forcing a college degree.
- **Some postings are much heavier:** every work-history block needs start/end
  dates, a reference and city/state, plus custom SMS, how-heard and EEO widgets.
  Budget for it, or deprioritize a weak-fit job with a heavy form.
- **"3+ years of X?" screeners:** answer honestly per technology (F6).
- Success: "Application Successful".

## J. SmartRecruiters (`jobs.smartrecruiters.com`): medium

- **"Easy Apply":** upload the resume, then fix what the parse missed.
  - Confirm-email is often blank.
  - Set LinkedIn and Website.
- **Work-history parse errors:** it can create a blank-title block (set it from
  the profile) and a bogus title-less block from client names inside another
  job (delete it).
- **Screening questions come at the final step.** They often include salary
  bands, AI-experience multiple choice, and "how did you hear" with no
  job-board option ("Other" is honest then). Answer honestly from the
  resume, and flag any judgment call in the summary.
- No signature. Success: "Application submitted!".

## K. Pinpoint (`<employer>.pinpointhq.com`): easy, but CAPTCHA

- No account (public apply). Resume, LinkedIn/portfolio, required essay
  answers, then radios.
  - Draft the essays only from the resume, honestly.
  - Ask the applicant to review them when the policy is `approve-each`.
- **A reCAPTCHA v2 "I'm not a robot" checkbox sits before Submit.** It's a
  human-only step: run STEP 4 (`pw.js submit`); it stops with `captcha`, and the
  applicant ticks the box and clicks Submit themselves ("CAPTCHA on Submit").
- Success: "Your application was received successfully".

## L. Unknown ATS

Jobs from the `ashby` feed board (`board-employer-feeds.md`) have `ats.type` `Ashby` and no playbook of their own; use this section, starting at `ats.url`.

1. Use the generic driving loop. Map fields from the profile, upload the resume,
   and advance page by page.
2. Fill what maps confidently. Surface anything ambiguous to the user rather than
   clicking through.
3. When done (or stuck), **add a short section to this file**: the URL pattern,
   steps, quirks, and what worked, dated. This file grows from real
   applications. Common systems not documented yet: Taleo/Oracle,
   SuccessFactors, UKG, Dayforce, Paradox ("Olivia" chat apply).
