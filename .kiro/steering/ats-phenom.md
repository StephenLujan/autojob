---
inclusion: manual
---
# Phenom (`careers.<employer>.com`): easy

The filling rules in `job-application.md` apply here too.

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
