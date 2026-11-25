---
inclusion: auto
name: ATS playbooks (Indeed smartapply, Workday, iCIMS, Lever, Phenom, Eightfold, JobAps)
description: Per-application-system quirks and procedures for filling job applications with pw.js — Indeed Easy Apply (smartapply), Workday, iCIMS, Lever, Phenom, Eightfold, Maryland JobAps, and what to do on an unknown ATS. Load when an application reaches one of these sites; read only the section that matches.
---
# ATS playbooks

Identify the system by URL, then read ONLY that section. The filling rules in
`job-application.md` apply on every system.

| URL contains | ATS | Section |
|---|---|---|
| `smartapply.indeed.com`, `indeed.com/...apply` | Indeed Easy Apply | A |
| `*.myworkdayjobs.com`, `*.wd1/wd5…` | Workday | B |
| `careers-<employer>.icims.com`, `*.icims.com` | iCIMS | C |
| `jobs.lever.co/` | Lever | D |
| `careers.<employer>.com` / `jobs.<employer>.com` with Phenom front end | Phenom | E |
| `hiring.<employer>.edu`, `*.eightfold.ai` | Eightfold | F |
| `jobapscloud.com` | JobAps (government) | G |
| anything else | unknown | H |

Difficulty, easiest first: Indeed Easy Apply, Phenom, Eightfold (warm), Lever,
iCIMS, Workday.

## A. Indeed Easy Apply (smartapply)

- **Going straight to review with no questions is NORMAL.** When the applicant's
  Indeed profile is filled in, "Apply now" can land on the `review-module` with
  nothing to fill. Still follow the submit policy.
- **"Target page has been closed" errors.** Route changes detach the main frame,
  so Playwright's title, locators and aria snapshot fail intermittently. `pw.js`
  uses evaluate, which keeps working. A read that fails right after advancing
  usually means the page is mid-transition: wait, then `scan` again.
- **State and similar fields are custom comboboxes** (`div[role="combobox"]`), not
  `<select>`. A sign is that `read` shows "Choose an option to continue" while
  `scan` doesn't list the field. Use `probeSelects`, then
  `comboPickReal "#<id>" "<option>"`.
- **Demographics with identical options.** Several "I choose not to respond"
  radios share the same text. Use `selectRadio "<question text>" "<option>"`, or
  `clickSelector "#<id>"` from `scan`.
- **Number screeners** (`number-input`, "How many years of X?"): enter the
  literal truthful number, even 0. They are common auto-knockouts.
- **"Qualification check" / "Apply anyway"** (`questions-module/intervention`):
  see filling rule F6. The `…/supporting-info` "Reason for applying" box is
  optional and not shared with the employer. Leave it blank.
- **Success** is the URL `…/post-apply` with the title "Your application has been
  submitted".
- **Expired listings** show "This job has expired on Indeed" at the top of
  `read`. Check before investing time.

## B. Workday (`*.myworkdayjobs.com`): hardest, expect cleanup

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
  then the leaf that names the real source (Indeed) or the nearest job-board leaf.
- **Application questions:** answer from `profile.answers`; ask for anything not
  there, then save it (rule F9). Typical ones: worked here before, relatives at
  the company, non-compete, government employment, sponsorship, 18+.
- **Honeypots:** leave oddly named or hidden fields such as `beecatcher` blank.
- **"Something went wrong" on save:** the session may have dropped. Sign in
  again; if needed, use "Use My Last Application" and re-enter the question
  answers.

## C. iCIMS (`careers-<employer>.icims.com`): hard the first time, easy after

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
- **Warm re-apply** (an account already exists at this employer) is smooth:
  - The profile is prefilled and there's NO hCaptcha (the button reads "Update
    Profile").
  - Earlier answers carry over, and it jumps to the job-specific step.
  - More jobs there: `careers-<emp>.icims.com/jobs/search?searchKeyword=<title>`.
    The apply URL pattern is `/jobs/<id>/<slug>/candidate?from=login`.

## D. Lever (`jobs.lever.co/<employer>`): CAPTCHA on Submit

- **Form:** a single page. Resume upload autofills name, email, phone and
  location; then custom question cards, then EEO selects, then Submit
  (`#btn-submit`).
- **hCaptcha** stays invisible until Submit, then a challenge appears: a hard
  stop for the applicant.
- **Each FAILED Submit strips the uploaded resume.** Re-upload it and verify it's
  attached before retrying.
- **Broken-posting failure:** Submit sometimes returns HTTP 400 "error verifying
  your application" even with the CAPTCHA solved.
  1. If that happens 2–3 times, have the applicant try in a normal browser.
  2. If it fails for them too, the employer's posting is broken. Run
     `jobs.js set <jobId> failed-abandoned --note "Lever captcha verification broken (HTTP 400)"`
     and move on.

## E. Phenom (`careers.<employer>.com`): easy

- No login wall and no manual CAPTCHA (an invisible reCAPTCHA passes on Submit).
- **Steps:** Personal Information → Work & Education → Job-Specific Questions →
  Voluntary (EEO) → Review → Submit. Each step's Next button is usually `#next`.
- **"Upload Resume"** fires an `alert()` ("You have Uploaded Resume
  Successfully"). `pw.js` accepts alerts automatically and lists them under
  `dialogs`.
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

## F. Eightfold (`hiring.<employer>.edu`, `*.eightfold.ai`): easy when warm

- Free-text answers cap at 599 characters, and the error shows only on submit.
  Keep drafts under ~500.
- A warm session (a prior application at this employer) prefills nearly
  everything. Only requisition-specific questions (degree, years, proficiency,
  salary) come up blank. Verify with a screenshot and set only the blanks.
- Some employers disclose that AI reviews the application while a human
  decides. Acknowledge if asked; it's not a blocker.

## G. JobAps (`jobapscloud.com`, e.g. Maryland state jobs)

Notes from one application (2026-10):
- **Account creation** asks for identity fragments (date of birth, last 4 of
  SSN, surname at birth). These come from `private.js`; ask the applicant before
  using them the first time.
- **Passwords are capped at 10 characters**, so the shared ATS password may not
  fit. Use a site-specific `ATS_PASSWORD_JOBAPS_<STATE>` in the applicant `.env`.
- **Final submit** fires a `confirm()`. Use `clickAccept "<submit css>"`, or add
  `--accept-dialogs` to the click.

## H. Unknown ATS

1. Use the generic driving loop. Map fields from the profile, upload the resume,
   and advance page by page.
2. Fill what maps confidently. Surface anything ambiguous to the user rather than
   clicking through.
3. When done (or stuck), **add a short section to this file**: the URL pattern,
   steps, quirks, and what worked, dated. This file grows from real
   applications. Common systems not documented yet: Taleo/Oracle, Greenhouse,
   SuccessFactors, UKG, Paradox ("Olivia" chat apply).
