# autojob

A [Kiro](https://kiro.dev)-driven job search and application helper. Kiro
searches Indeed from the applicant's own logged-in Chrome, filters jobs by
commute (public transit or driving, checked against the real street address with
the Google Routes API), writes a ranked shortlist, and fills out applications on
Indeed Easy Apply and employer systems (Workday, iCIMS, Lever, Phenom,
Eightfold…).

A person stays in the loop. They do the sign-ins, CAPTCHAs, email verification
and 2FA, and by default they approve every Submit. Answers come only from the
applicant's own profile and resume. The agent is instructed never to invent
experience and to answer screening questions truthfully.

Several applicants can share one checkout. Each gets a private, gitignored
folder under `applicants/` with their profile, resume, secrets, Chrome profile
and job history.

## Requirements

- Windows 10/11 (the steering assumes PowerShell; the scripts also run on macOS/Linux)
- [Node.js](https://nodejs.org) 18 or newer
- Google Chrome
- Kiro
- A Google Maps Platform API key with the **Routes API** enabled, if you use the
  commute filter

## Setup

```powershell
git clone <this repo> C:\autojob
cd C:\autojob
npm install
copy .env.example .env     # then put your GOOGLE_MAPS_API_KEY in .env
```

Open the folder in Kiro and say something like: **"Set up a new applicant from
this resume"**, attaching or pointing at the PDF. Kiro creates
`applicants/<id>/`, extracts the resume, drafts the profile, and asks the
applicant what a resume can't answer: commute, availability, pay, work
authorization, and how much autonomy Kiro gets. Then it opens a dedicated Chrome
window for the applicant to sign in to Indeed.

Then:
- **"Build a new shortlist"** searches, checks commutes, and writes
  `applicants/<id>/jobs/shortlist-YYYY-MM-DD.md`.
- **"Apply to the next job on the shortlist"** works through it, one job at a
  time. If a session dies mid-application, the next one resumes where it stopped.

## How it's organized

| Path | |
|---|---|
| `.kiro/steering/` | Instructions Kiro follows. `job-hunting.md` is the entry point. |
| `scripts/` | Small Node scripts Kiro runs: browser driver (`pw.js`), job tracker (`jobs.js`), commute check, address lookup, applicant management |
| `applicants/_template/` | Template for a new applicant's profile and secrets |
| `applicants/<id>/` | One applicant's private data (gitignored) |

Common commands (Kiro normally runs these itself):

```powershell
node scripts/applicant.js list            # applicants, and which one is active
node scripts/applicant.js use <id>        # switch applicant
node scripts/launch_chrome.js             # open the active applicant's Chrome
node scripts/jobs.js stats                # job tracker summary
node scripts/jobs.js next                 # the next job to apply to
node scripts/check_commute.js --test "123 Main St, Baltimore, MD 21201"
```

## Privacy

`applicants/*` (except the template), `.env` files and screenshots are
gitignored. An applicant folder holds personal data and a Chrome profile with
live logins. Delete the folder when you stop helping that person.

## Caveats

- Automating job sites may conflict with their terms of service. This tool keeps
  a human present, uses the person's own browser session, and paces page loads.
  You are responsible for how you use it.
- Site layouts change. When a selector or flow breaks, Kiro is told to stop and
  report rather than guess. Fixes and new ATS notes go in
  `.kiro/steering/ats-playbooks.md`.
