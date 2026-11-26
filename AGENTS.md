<!-- GENERATED FILE. Do not edit by hand.
     Source: .kiro/steering/*.md front-matter + scripts/gen_agents_md.js
     Regenerate: node scripts/gen_agents_md.js   (verify: node scripts/gen_agents_md.js --check) -->
# autojob: instructions for coding agents

A Playwright-based job search and application helper. You drive a real,
logged-in Chrome over CDP for one **applicant** at a time. The detailed
instructions live in `.kiro/steering/`; this file holds the core rules and
tells you which file to read for which task.

The docs were written for Kiro: "Kiro" means "you", and the `inclusion:`
front-matter in steering files can be ignored.

## Start of every session

1. Run `node scripts/applicant.js list` to see the applicants and which is active.
   Switch with `node scripts/applicant.js use <id>`. No applicant yet: read `applicant-setup.md`.
2. Read the active applicant's `applicants/<id>/profile.js`, `notes.md` and `resume.md`.
   With the steering docs they are the ONLY sources of answers you may type into an application.
3. Run `node scripts/applicant.js show` and fix or report anything under `problems`.
4. Start the browser with `node scripts/launch_chrome.js` and check each board with
   `node scripts/pw.js session <board>`. Run these commands yourself.
   `signedIn: false`: follow that board's doc (plain username/password logins are yours to fill
   with `pw.js fillSecret`; Google or 2FA sign-ins need the applicant). `blocked: true`: an
   anti-bot check, see the board doc.
5. Confirm it is the right person: `node scripts/pw.js read` on the account page must show the
   applicant's name or email. If not, STOP: wrong window or profile.

Never mix applicants. Every script acts on the active applicant (or `--applicant <id>`).

## Non-negotiables

- **Truthful answers only.** Never fabricate experience, dates, titles, credentials or
  references. A knockout screener gets the true answer even if it filters the applicant out;
  tell the user the tradeoff.
- **Source every answer** from profile.js, notes.md, resume.md or the steering docs. A value
  that is `null` or missing means ASK the applicant, then save the answer to profile.js
  (recurring questions go in `answers.other`).
- **Submit follows `policies.submit`.** `approve-each` (default): stop at the final review and
  get the applicant's OK before Submit. `autonomous`: click Submit once every field is sourced.
- **Hard stops** (pause and say exactly what you need; never work around them): CAPTCHAs and
  anti-bot walls, email-verification links, 2FA/OTP codes, SSO-only sign-in, any field you
  can't source.
- **One CDP process at a time.** Run browser scripts one after another, never two at once.
- **Job statuses change only through `node scripts/jobs.js`.** Never hand-edit `jobs.json`
  or `apply_log.json`.
- **Secrets stay in files.** Never print values from `.env`, `applicants/<id>/.env` or
  `private.js`. Never store anyone's email or Google password.

## How to load the docs

- Read a file below only when its row matches your current task. Never preload the directory.
- Read a matching file fully, once per task. Do not re-read it.
- `ats-playbooks.md` is long: run `grep -n '^## ' .kiro/steering/ats-playbooks.md`, then read
  only the section for the ATS in the URL, using a ranged read.
- **Resuming applications:** when applying, run `node scripts/jobs.js next` first. It names the
  job and where a previous session stopped.

## Which file to read

`.kiro/steering/job-hunting.md` is the full START HERE doc; the rules above are taken from it. Read it
only if you need details beyond them (file map, status lifecycle, Windows notes).

| Situation | File | Read when |
|---|---|---|
| Adding a job board | `.kiro/steering/adding-a-job-board.md` | When asked to add, support, or repair a job board integration |
| Setup (new machine, new applicant, Chrome profile, keys) | `.kiro/steering/applicant-setup.md` | For any setup, onboarding, or "new person" task |
| ATS playbooks (Workday, iCIMS, Lever, Phenom, Eightfold, Greenhouse, Talemetry, Paylocity, SmartRecruiters, Pinpoint, JobAps) | `.kiro/steering/ats-playbooks.md` | When an application reaches an employer's application site; read only the section that matches |
| Job board - Indeed | `.kiro/steering/board-indeed.md` | Whenever a task searches Indeed, opens Indeed job pages, or applies through Indeed Easy Apply |
| Job board - MWEJobs (Maryland Workforce Exchange) | `.kiro/steering/board-mwejobs.md` | Whenever a task searches MWEJobs, opens MWE job pages, applies to a job found on MWEJobs, or records an application in MWEJobs |
| Filter - security clearance | `.kiro/steering/filter-clearance.md` | When an applicant's profile.search.filters includes "clearance", or when judging a posting's clearance requirement |
| Job application (apply from the shortlist, resumable) | `.kiro/steering/job-application.md` | Whenever filling out or submitting an application |
| Job search and shortlisting (all boards, address lookup, commute filter) | `.kiro/steering/job-search.md` | When searching for jobs, checking commutes, or writing a shortlist |
| A job board not listed above | `.kiro/steering/board-<id>.md` | Read when a task searches, opens or applies on board `<id>` (one doc per board, id = `scripts/boards/<id>.js`) |
| A screening filter not listed above | `.kiro/steering/filter-<id>.md` | Read when `profile.search.filters` includes `<id>` (one doc per filter, id = `scripts/filters/<id>.js`) |
