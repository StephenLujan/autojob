---
inclusion: manual
---
# iCIMS (`careers-<employer>.icims.com`): hard the first time, easy after

The filling rules in `job-application.md` apply here too.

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
