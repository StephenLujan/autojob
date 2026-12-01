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
  tenant. It carries over My Information and My Experience (including the
  months typed into the work-history dates), but the questions on Application
  Questions and Voluntary Disclosures must be answered again.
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
  use `selectOption` for those. The Application Questions and Voluntary
  Disclosures dropdowns are buttons (ids like `primaryQuestionnaire--<hex>`,
  `personalInfoUS--gender`, `personalInfoUS--hispanicOrLatino`,
  `personalInfoUS--veteranStatus`, aria-label "<question> Select One Required").
  `fillKnown` does not answer them; it lists each in `left` with its question
  and id. Answer with `comboPickReal "#<id>" "<option>"`. Options match the exact
  text, else a whole word, so "Male" never picks "Female".
- **My Information phone:** `fillKnown` fills only "Phone Number". "Country Phone
  Code" (a multiselect that already shows "United States of America (+1)") and
  "Phone Extension" are left. A prefilled number in another format, such as
  "(555) 555-0142", counts as the same number.
- **Several blocks share a label** (every work-history block has "Job Title*"):
  `fill "#<field id>" "<value>"` targets one field, or use `fillPlan` with `{ id }`.
- **"How did you hear"** ("How Did You Hear About Us?", id `source--source`) is a
  hierarchical picker. Open the job-board group, then the leaf that names the
  real source (the board the job came from) or the nearest job-board leaf. At T.
  Rowe Price there is no MWE or Maryland option; "Other" in the Job Board group
  was used (2026-11-30).
  - `listOptions` shows only the rendered (virtualized) part of a long submenu;
    an option you can't see may exist further down. Scroll or type to filter.
  - `comboPickReal` lists the actual selection in `selected` (the pills, ids
    `pill-<id>`) and is not ok when the pills show a different option than the
    one asked for, or when typing found no matching option. It no longer presses
    Enter blindly (that once picked "Indeed"). Check `selected` after every pick.
  - To remove a wrong pill:
    `clickSelector "#pill-<id> [data-automation-id='DELETE_charm']"`.
- **Application questions:** answer from `profile.answers`; ask for anything not
  there, then save it (rule F9). Typical ones: worked here before, relatives at
  the company, non-compete, government employment, sponsorship, 18+.
  Sponsorship and work-authorization answers: F3 in `job-application.md` governs.
- **Honeypots:** leave oddly named or hidden fields such as `beecatcher` blank.
- **"Something went wrong" on save:** the session may have dropped. Sign in
  again; if needed, use "Use My Last Application" and re-enter the question
  answers.
