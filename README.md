# autojob

A [Kiro](https://kiro.dev)-driven job search and application helper. It also
works with other coding agents (see [Other agents](#other-agents)). Kiro
searches job boards from the applicant's own logged-in Chrome, filters jobs by
commute (public transit or driving, checked against the real street address with
the Google Routes API), writes a ranked shortlist, and fills out applications on
the boards' own apply forms and on employer systems (Workday, iCIMS, Lever,
Phenom, Eightfold…).

A person stays in the loop. This is a helper-operated tool: the applicant does
the sign-ins, CAPTCHAs, email verification and 2FA, and approves every Submit
(`policies.submit: 'approve-each'`, the default; keep it, since `autonomous` is
meant only for the person who maintains this tool). Answers come only from the
applicant's own profile and resume. The agent is instructed never to invent
experience and to answer screening questions truthfully.

Several applicants can share one checkout. Each gets a private, gitignored
folder under `applicants/` with their profile, resume, secrets, Chrome profile
and job history.

## Requirements

- Windows 10/11 (the steering assumes PowerShell; the scripts also run on macOS/Linux)
- Kiro, or another coding agent with a shell (see [Other agents](#other-agents))
- A Google Maps Platform API key with the **Routes API** enabled, if you use the
  commute filter

Kiro installs the rest (Node.js 22+, the project's packages, Google Chrome) if
they're missing.

## Setup

You don't need to be a developer.

1. Get this folder onto the computer. Either clone it with Git, or on GitHub
   click **Code → Download ZIP** and unzip it somewhere like `C:\autojob`. While
   the repo is private, you need to be added as a collaborator to see it.
2. Open the folder in Kiro and say: **"Set up autojob for me."** Kiro checks the
   computer and installs anything missing (Node.js, then the project's packages
   with `npm install`), explaining each step as it goes. It asks before
   installing any program, and it creates the `.env` file for the Maps key.
3. Kiro then sets up the applicant. Attach or point to their resume PDF. Kiro
   creates `applicants/<id>/`, extracts the resume, drafts the profile, and asks
   what a resume can't answer: commute, availability, pay, work authorization,
   and how much autonomy Kiro gets. Then it opens a dedicated Chrome window for
   the applicant to sign in to their job boards.

Developers can do step 2 by hand: `npm install`, then `copy .env.example .env`
and add `GOOGLE_MAPS_API_KEY`. `npm test` runs the unit tests in `test/` (no
browser or network needed). `npm run test:browser` runs the browser tests in
`test/browser/` against local pages in a headless Chromium (Playwright's own
build; they skip when it isn't installed).

## What to say

You talk to Kiro in plain words; it runs the commands and answers in plain
words too (never JSON or commands). For example:

- **"Set up autojob for me."** First-time setup of the computer and a new applicant.
- **"Build a new shortlist."** Searches, checks commutes, and writes
  `applicants/<id>/jobs/shortlist-YYYY-MM-DD.md`.
- **"Apply to the next job."** One job from the shortlist, start to finish. If a
  session dies mid-application, the next one resumes where it stopped. Start a
  new chat for each application.
- **"What's the status?"** The shortlist, what's next, and any paused board.
- **"I solved the CAPTCHA."** (or "I clicked the email link", "I signed in")
  after a stop that needed you, so Kiro carries on.
- **"Stop for today."** Kiro stops at a safe point and says where the next
  session picks up.

## Other agents
The steering lives in `.kiro/steering/`, which Kiro loads on its own. Other
coding agents (Claude Code, Codex CLI, Cursor, Gemini CLI and similar) start from
`AGENTS.md`. It holds the core rules and a table that says which steering file to
read for which task, so the agent loads only what it needs. `CLAUDE.md` and
`GEMINI.md` each contain just `@AGENTS.md` for the tools that look for those names.

The agent needs a shell and file access, and a model that follows long, strict
instructions. Chat-only apps can't run the scripts or reach the local Chrome.
Sandboxed or cloud agents can't reach the applicant's logged-in Chrome either.

`AGENTS.md` is generated from the steering front-matter:

```
node scripts/gen_agents_md.js          # regenerate
node scripts/gen_agents_md.js --check  # fail if out of date (also run by npm test)
```

Its core rules are a short, reviewed summary of `job-hunting.md`. If that file
changes, the check fails until you review the summary and update the hash in the
generator.

## Job boards

| Board | id | Notes |
|---|---|---|
| Indeed | `indeed` | Search, address lookup, Easy Apply |
| MWEJobs (Maryland Workforce Exchange) | `mwejobs` | Form-based search, hands off to employer sites, records each application on MWE afterwards |

Each board is one module in `scripts/boards/<id>.js` plus one steering doc,
`.kiro/steering/board-<id>.md`. To add one, ask Kiro to "add support for
<board>"; the pattern and checklist are in
`.kiro/steering/adding-a-job-board.md`. Applicants choose boards with
`search.boards` in their profile.

Optional **screening filters** (`scripts/filters/<id>.js`, enabled per applicant
with `search.filters`) sort jobs before anyone reads them. `screen_jobs.js` runs
them over the full saved posting text of each tracked job and gives a verdict
(`clear`, `flagged` or `unverified`) with quoted evidence. `clearance` sets aside
jobs that need an active security clearance, which is most software jobs near
DC/Baltimore.

## Feature freeze

No new screening filters, feed boards or address modes until a cheap model
passes the practice trials in `practice/` (see `practice/README.md`). Each one
adds rules every session has to carry. Fixes to what exists are welcome.

## How it's organized

| Path | |
|---|---|
| `.kiro/steering/` | Instructions Kiro follows, loaded when a task needs them. The core rules are in `AGENTS.md` (always loaded); `job-hunting.md` is the full start doc. |
| `scripts/` | Small Node scripts Kiro runs: session start (`start.js`), browser driver (`pw.js`), job tracker (`jobs.js`), the batch search steps (`run_search.js`), profile writer (`setup_profile.js`), commute check, address lookup, applicant management |
| `scripts/boards/` | One module per job board (`_template.js` documents the interface) |
| `scripts/filters/` | One module per screening filter, run by `screen_jobs.js` |
| `AGENTS.md` | Generated router for non-Kiro coding agents (`scripts/gen_agents_md.js`; `CLAUDE.md` and `GEMINI.md` import it) |
| `test/`, `test/browser/` | Unit tests (`npm test`) and headless-browser tests on local pages (`npm run test:browser`) |
| `practice/` | A local practice job site with traps, a fictional applicant and a grader, to qualify a model before it applies for real people (`practice/README.md`) |
| `applicants/_template/` | Template for a new applicant's profile and secrets |
| `applicants/<id>/` | One applicant's private data (gitignored) |
| `archive/` | Historical design records (the old `.kiro/specs`); superseded, don't follow them |

Common commands (Kiro normally runs these itself):

```powershell
node scripts/start.js                     # start of every session: checks, Chrome, sign-ins, what's next
node scripts/applicant.js list            # applicants, and which one is active
node scripts/applicant.js use <id>        # switch applicant
node scripts/setup_profile.js next        # the next open profile question during setup
node scripts/launch_chrome.js             # open the active applicant's Chrome
node scripts/run_search.js                # the batch search steps: feeds, screening, job-page visits, full-text re-screen, commute
node scripts/jobs.js status               # plain-sentence summary for the user
node scripts/jobs.js stats                # job tracker summary
node scripts/jobs.js next                 # the next job to apply to
node scripts/check_commute.js --test "123 Main St, Baltimore, MD 21201"
```

## Privacy

Chat transcripts hold a copy of the applicant. Their resume, address, form
answers and the job pages Kiro reads go to whoever hosts the AI model, and
commute origins and destinations go to Google (Routes API). Tell the applicant
before setup. Treat chat history as personal data, especially when several
applicants share one checkout: one applicant per chat.

`applicants/*` (except the template), `.env` files and screenshots are
gitignored. An applicant folder holds personal data and a Chrome profile with
live logins. Delete the folder when you stop helping that person.

What to keep and what may go (the rules are tied to events, not dates):

- A job that was never applied to (`skipped`, `expired`, `failed-abandoned`):
  its posting text, answers log, fill plans and screenshots may be deleted with
  the applicant's OK.
- An applied job keeps everything while the applicant may need proof, for
  example work-search records for unemployment benefits.
- Staged board fixtures (`fixtures-staging/`) are deleted once a person has
  reviewed them.
- The Chrome profile and the whole applicant folder go when you stop helping
  that person (ask first).

`node scripts/applicant.js cleanup` lists the files these rules allow deleting,
with counts and sizes, and deletes nothing. `--apply` deletes exactly those. It
never touches `jobs.json`, `apply_log.json`, `profile.js`, `.env`, `private.js`
or `chrome-profile/`.

## Caveats

- Automating job sites may conflict with their terms of service. This tool keeps
  a human present, uses the person's own browser session, and paces page loads.
  You are responsible for how you use it.
- Site layouts change. When a selector or flow breaks, Kiro is told to stop and
  report rather than guess. Fixes and new ATS notes go in
  `.kiro/steering/ats-<id>.md` (one file per ATS; a new ATS also gets its URL
  pattern in `scripts/lib/ats.js`).
