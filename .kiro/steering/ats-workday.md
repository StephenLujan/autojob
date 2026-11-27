---
inclusion: manual
---
# Workday (`*.myworkdayjobs.com`): hardest, expect cleanup

The filling rules in `job-application.md` apply here too.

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
