---
inclusion: auto
name: Setup (new machine, new applicant, Chrome profile, keys)
description: First-time computer setup, a new applicant from a resume, the setup interview, Chrome profiles and the Maps key. Load for any setup or new-person task.
---
# Setup

This is a helper-operated tool: the applicant handles CAPTCHAs, 2FA and email
links, and approves each Submit. Say so when you set someone up.

## 0. First-time machine setup

The people using this are usually not developers. Do every step yourself. Before
each step, tell the user in one or two plain sentences what you're doing and
why. For example: "I'm installing Node.js, the free program these scripts run
on. Windows will ask you to allow it." Never ask them to type commands. Get
their OK before installing any program on their computer.

1. **Node.js 22 or newer** (npm comes with it). Any version from 22 up is fine:
   winget installs the current LTS, which may be newer than 22.
   - Check with `node --version`.
   - On Linux, use the distro's package manager (e.g. `sudo dnf install nodejs`)
     instead of the Windows steps below. Inside a distrobox or toolbox
     container, install it in the container.
   - If it's missing or older than v22, install it with
     `winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements`.
     Windows shows a permission prompt, and the user clicks Yes.
   - **No `winget`** (older Windows): run
     `Start-Process "https://nodejs.org/en/download"`. Walk the user through
     downloading and running the Windows Installer (.msi) with the default options.
   - **Refresh PATH.** The open terminal won't see the new install. Refresh it with
     `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`,
     then check `node --version` again. If it still isn't found, use the full path
     `& "C:\Program Files\nodejs\node.exe"`, or ask the user to close and reopen Kiro.
   - A freshly installed Node's PATH must be refreshed in every new shell call,
     since each call starts clean. When `npm` is not found, run the tests with
     `node --test test/`.
2. **Project packages.** In the repo root, run `npm.cmd install`.
   - Tell the user it downloads the libraries the scripts need (Playwright and a
     few others) into this folder's `node_modules`. Nothing is installed
     system-wide. It takes a minute or two.
   - Use `npm.cmd`, not `npm`. In PowerShell, plain `npm` is a script that Windows
     often blocks ("running scripts is disabled on this system"). Don't change
     the execution policy to get around that.
   - Warnings are normal. Only lines starting with `npm error` mean it failed.
   - Run it again after updating the repo if `package.json` changed.
3. **Google Chrome.** Check that it's installed:
   `Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"`, and the
   same under `${env:ProgramFiles(x86)}` and `$env:LOCALAPPDATA`. If none exist,
   install it with
   `winget install --id Google.Chrome -e --accept-source-agreements --accept-package-agreements`.
4. **Secrets file.** If `.env` is missing, run `Copy-Item .env.example .env`.
   - The Google Maps key comes from whoever runs this setup; it may be a helper's
     key. Open the file for them (`notepad .env`) so they can paste it in, or
     write it yourself if they give it to you.
   - Without a key, everything works except the commute filter. Section D
     explains how to get one.
5. **Check:** `node scripts/applicant.js list` prints `"ok": true`. Tell the user
   the computer is ready, then continue with section A.

## A. New applicant from a resume

1. **Create the folder.** Pick an id like `jane-doe` (lowercase, hyphens) and run
   `node scripts/applicant.js new <id>`. This copies `applicants/_template/`, picks a
   Chrome port no other applicant uses (from 9300 up), and makes the new applicant
   active. It limits the folder to the owner (700, and 600 on `.env` and
   `private.js`).
   - **Windows:** file modes don't protect folders there. The output has a
     `permissionsNote` with an `icacls` command. It removes inherited access and
     gives only the person's own account full control. Explain that, and with
     their OK run it in PowerShell. (This command is untested.)
2. **Get the resume.** Ask the user for the file and copy it into
   `applicants/<id>/`. Employers see the filename, so prefer
   "Firstname Lastname Resume.pdf". A Word file must be exported to PDF first.
   Set `resumeFile` in `profile.js`.
3. **Extract and structure the text.** Run `node scripts/extract_resume.js`. It
   writes `resume_raw.txt` (the text as extracted; never edit it) and
   `resume.md` (the same text with bullets as `- `, page breaks and page numbers
   removed, and most wrapped lines rejoined). A warning about very little text
   means a scanned image: ask for a text-based PDF. Then read `resume.md` in
   full and fix its layout. Change layout only, never wording:
   - Rejoin lines the cleanup missed: a line that continues the bullet or
     sentence above it, and split words such as "ef fi cient".
   - Turn existing lines into headings: the name `#`, each section title the
     resume prints `##`, each job's employer line `###`, and a client or project
     inside one job `####`. Under a job's heading go its title, location and
     dates lines, then its bullets. Move a dates line under its job's heading
     when the resume prints dates first.
   - Never write new heading text, reword, or drop anything, including text that
     looks odd (a greeting, a typo). Only join or move lines and add `#` and `-`.

   ```markdown
   # Jane Doe
   ## Experience
   ### Example Co, Springfield - Shift Leader
   July 2020 - July 2024
   - Trained new employees on company policies
   ```

   Run `node scripts/extract_resume.js --check`. It must print `"ok": true`.
   Otherwise it lists every word added (`line` in `resume.md`) or missing (`line`
   in `resume_raw.txt`); fix them and run it again. The check ignores line order,
   so make sure each job's bullets are the ones listed under it in `resume_raw.txt`.
4. **Draft `profile.js` from the resume** with `node scripts/setup_profile.js`.
   It edits one value at a time, keeps the file's comments, and refuses (writing
   nothing) any change that adds a problem `applicant.js show` would report.
   Never edit `profile.js` by hand during setup.
   - `node scripts/setup_profile.js next` names the next open question (a value
     that is `'TODO'`, `null` or empty), its format, and the command to use.
     Fill it, or `skip <path>` to leave it as it is. Work through `next` until it
     says every question is answered or skipped.
   - `set <path> <value>` writes one value. The value is JSON (`true`, `40`,
     `["Cashier", "Customer Service"]`, `{"onsite": 40, "hybrid": 60}`) or plain
     text. Fill identity and contact, `education`, `highestEducation`,
     `certifications`, and a 2–4 sentence `summary` paraphrased from the resume.
     Do not compute `experienceYears`; skills go in the `skills` block below.
   - **Work history:** one `add-job` per job, e.g.
     `node scripts/setup_profile.js add-job '{"title":"Shift Leader","employer":"Example Co","location":"City, ST","start":"2020-07","end":"2024-07"}'`.
     Dates are `YYYY-MM`, or `YYYY` when the resume shows years only; `end` may
     be `present`. It keeps the list most recent first and prints each job's
     index (0 = most recent).
   - **Windows PowerShell 5.1** drops the double quotes inside JSON arguments to
     `setup_profile.js add-job` and `set`. Pass the JSON through a small node
     script that calls `child_process.spawnSync` with the arguments as an array.
   - **Classify each skill in `resume.md`.** A skill is *paid* (`skills.paid`) if
     it appears in a work-history job's bullets or title. A skill is *other*
     (`skills.other`) if it appears only outside work history: projects,
     hobbies, education, or a skills list.
   - **Paid skills:** `node scripts/setup_profile.js skill-years "<skill>" <indexes of the jobs that used it, e.g. 0,2>`.
     It merges overlapping jobs so they count once, counts `present` as this
     month, and counts whole months; years round down. A year-only start counts
     from December and a year-only end until January, so years are never
     overstated. It prints the arithmetic to show the applicant in the
     interview, e.g. "Customer service: 2019-03 to 2021-06 plus 2021-09 to
     2024-07 = 5 years 1 month, so 5". Add `--write` to save `years` and
     `lastUsed` (the end of the most recent of those jobs) in `skills.paid`.
   - **Other skills:** `node scripts/setup_profile.js add-other-skill "<name>" ["<short note>"]`.
     Ask the applicant for hobby, self-taught and personal-project skills in the
     interview and add them the same way.
   - **Unclear cases:** when you can't tell whether a skill was used in a paid
     job, or which jobs used it, set the uncertain field (`years` or `lastUsed`)
     to `null` and ask in the grouped interview message in step 5.

   Draft `search.titles` from their history, as suggestions to confirm.
5. **Interview the applicant.** First tell them, in plain words, what happens to
   their data: this chat holds a copy of them. Their resume, address, form
   answers and the job pages go to whoever hosts the AI model, and commute
   start and end points go to Google. Treat the chat history as personal data,
   and use one chat per applicant (never two applicants in one chat).
   A resume can't answer the questions below. Ask in one compact,
   grouped message in plain language; `setup_profile.js next` lists the open
   ones with their wording. Record each answer with `set` (or the command
   `next` names). Anything they skip stays `null` (use `skip <path>`), and the
   agent will ask again when a form needs it.
   - **Contact:** are the resume's email, phone and address current? Preferred name?
   - **Getting to work:** home address (commute start). Transit, drive, bike or
     walk? What time do they usually need to arrive (e.g. 9:00 AM)? What's the
     longest acceptable trip, and is it different for fully onsite vs. hybrid
     jobs? For transit, are transfers OK? Do they have a car and a driver's
     license? These fill the `commute` block: `origin`, `arriveBy`, `timeZone`,
     `maxMinutes` (a number or `{ onsite, hybrid }`), `maxTransfers`, `hasCar`,
     `driversLicense`. Record the answers now, but leave `commute.mode` `OFF`
     (the template's default) until a Google Maps key is set up (section D);
     then `set commute.mode TRANSIT` (or `DRIVE`, `BICYCLE`, `WALK`).
   - **Eligibility:** which applies: `authorized` (authorized to work in the US
     now, no sponsorship now or later), `needs-sponsorship` (authorized now, will
     need sponsorship later) or `eligible-not-authorized` (not authorized now; an
     employer must sponsor or petition)? `set answers.workAuthStatus <answer>`.
     (That one field is enough; `pw.js fillKnown` reads it.)
     Also: 18 or older? 21 or older (only for alcohol-serving roles)?
   - **Languages:** which languages do they use? For each, is it certified (ask
     the certificate name and level, e.g. `B2`; record `type: 'certified'`,
     `certificate`, `level`) or self-assessed (`basic`, `conversational` or
     `fluent`; record `type: 'self-assessed'`, `level`, no certificate)? Never
     record a certificate they don't hold. This fills `languages`, e.g.
     `set languages '[{"language":"Spanish","type":"self-assessed","level":"conversational"}]'`.
   - **Schedule:** days and hours available, shifts they can't work, full or part
     time, earliest start date.
   - **Pay:** desired pay, or a minimum.
   - **Contact:** OK to get texts about their own applications? (Separate from
     marketing and data-sharing opt-ins, which default to No.) This fills
     `answers.jobRelatedTexts`.
   - **Targets:** roles and areas they want, and anything to avoid (employers,
     roles, industries, shifts).
   - **Job boards:** which boards to search. `applicant.js show` lists the
     available ones under `boards.available`. Do they already have accounts on
     them? This fills `search.boards`. A board with its own username/password
     login (e.g. MWEJobs) needs those credentials in the applicant `.env`, under
     the names its board doc gives.
   - **Workplace and employment:** remote, hybrid, onsite? Permanent only, or
     contract and temporary too? These fill `search.workplace` and
     `search.employment`. For hybrid/onsite, the commute questions above apply.
   - **Screening filters:** list the files in `scripts/filters/` and ask about
     any that fit. For example `clearance` suits someone without an active
     security clearance searching near DC/Baltimore. This fills `search.filters`.
   - **Batch size:** how many keepers per shortlist run (`search.shortlistTarget`,
     `null` for no limit) and applications per chat (`policies.jobsPerSession`,
     1 by default: one application per chat keeps the chat short, and resuming
     is free; `null` for no limit).
   - **Policies:** approve each Submit, or let Kiro submit once every field is
     sourced? Recommend approving each Submit (`policies.submit: 'approve-each'`,
     the default). `autonomous` is only for the person who maintains this tool. EEO questions: decline, or answer? If they answer, record each
     answer with `node scripts/setup_profile.js set-private eeoAnswers.<gender|race|hispanicLatino|veteran|disability> "<answer>"`;
     it prints only the key, and you never read `private.js`. Type their name
     into e-signature fields, or stop so they sign? When a truthful answer fails
     a job board's screener, "Apply anyway": ask each time, yes, or no?
   - **Gaps:** every `null` in `skills.paid` (`years` or `lastUsed`) that the
     resume dates don't settle, and any paid-versus-other classification you
     were unsure of. Ask how long and when they last did that skill, or whether
     it was paid work.
   Don't ask for SSN, date of birth or similar now. `private.js` is filled only
   when a portal requires it and the applicant agrees.
6. **Write it down.** Answers go in `profile.js` through `setup_profile.js`; a
   recurring question goes in `answers.other`, worded as the question:
   `set "answers.other.Have you worked for this company before?" No`. Put
   experience facts and standing decisions in `notes.md` (e.g. "Barista: about 3
   months. Answer '1+ year barista?' with No.").
7. **Read it back.** Show the applicant a short summary: name, contact, work
   history with dates, commute rule, schedule, pay, and policies. Get a "looks
   right" before the first application.
8. **Secrets** go in `applicants/<id>/.env` (copied from the template):
   - `ATS_USERNAME` (usually their email) and `ATS_PASSWORD`. This must be a NEW
     password used only for job-site accounts (Workday, iCIMS and others make one
     account per employer). It must never be their email password. Best: ask the
     applicant to type it into the file themselves.
   - Wrap any value containing `#` in single quotes (`KEY='pa#ss'`). Unquoted,
     everything after the `#` is treated as a comment and the password silently
     breaks. `applicant.js show` warns about this.
   - The Maps key comes from the repo-root `.env` by default. Set
     `GOOGLE_MAPS_API_KEY` here only if this applicant brings their own key.
9. **Chrome profile:** do section B. Do the sign-in and run `node scripts/start.js`
   now, before the first search, so a problem such as a failed identity check shows
   up early. `start.js` reports a board whose session dropped as a plain sign-in
   problem.
10. Run `node scripts/applicant.js show`. It should report `ok: true`. The
    `unknownAskWhenNeeded` list is fine to leave.

## B. Create or recreate the applicant's Chrome profile

**Why a dedicated profile:**
- Google blocks sign-in in browsers that automation launched ("this browser may
  not be secure", because `navigator.webdriver` is set). So Kiro never automates
  the login. The applicant signs in once by hand in a normal Chrome started with
  remote debugging, and Kiro attaches to it over CDP.
- Since Chrome 136, Chrome ignores `--remote-debugging-port` on the everyday
  default profile, so each applicant gets their own user-data dir:
  `applicants/<id>/chrome-profile`.
- Copying a profile from another machine or user doesn't work, because Chrome
  encrypts cookies per Windows user.

**Create:**
1. `node scripts/launch_chrome.js` opens Chrome at the first board's account
   page. Set `CHROME_PATH` if Chrome is installed somewhere unusual.
2. For each board in `search.boards`, run `pw.js session <board>`. The applicant
   signs in in that window and handles any 2FA; the board's doc says how sign-in
   works there. Never type or store their Google or email password.
3. On each board, check their profile: the current resume is uploaded and
   contact info is right. Board apply forms pull from it. You can drive this
   with `pw.js` (`upload` defaults to the applicant's resume).
4. Don't sign the applicant in to their email in this window: it would put
   their inbox in reach of the scripts and of instructions hidden in emails.
   They open verification links on their own phone or browser; if a link must
   open in this window, they paste it into a new tab here themselves.
5. Verify as in `job-hunting.md` → "Bring up the browser", including the
   right-person check.

**Recreate** (broken profile, wrong account, or handing over to someone new):
1. Close every window of that Chrome profile. If `launch_chrome.js` reports
   `alreadyRunning`, it's still open.
2. With the user's OK, delete `applicants/<id>/chrome-profile`. This signs the
   applicant out of everything in that profile. In PowerShell:
   `Remove-Item -Recurse -Force applicants\<id>\chrome-profile`
3. Do **Create** again.

**Ports:** each applicant has a unique `browser.cdpPort`. If `launch_chrome.js`
reports `alreadyRunning` but the window belongs to someone else, close it or give
this applicant a different port. `applicant.js show` warns about duplicate ports.

**Privacy:** `chrome-profile/` holds the applicant's live logins. When you stop
helping someone, delete their whole `applicants/<id>/` folder (ask first).

**Keeping and deleting files.** Files of a job never applied to (`skipped`,
`expired`, `failed-abandoned`): posting text, answers log, fill plans and
screenshots may be deleted with the applicant's OK. Applied jobs keep
everything while the applicant may need proof (work-search records). Staged
fixtures go once a person has reviewed them. `node scripts/applicant.js cleanup`
lists what the rules allow deleting and deletes nothing; with the applicant's OK,
`node scripts/applicant.js cleanup --apply` deletes exactly those files. It never
touches `jobs.json`, `apply_log.json`, `profile.js`, `.env`, `private.js` or
`chrome-profile/`.

## C. Update an existing applicant from a new resume

1. Copy the new PDF into their folder and set `resumeFile`.
2. Run `node scripts/extract_resume.js`. The old `resume.md` is kept as
   `resume.prev.md`. Structure the new `resume.md` as in A.3 and run
   `node scripts/extract_resume.js --check` until it prints `"ok": true`.
3. Compare the new `resume.md` with `resume.prev.md`, `profile.js` (work
   history, dates, education, skills, certifications) and `notes.md`. List the
   differences for the applicant and update only after they confirm. Classify
   any new or changed skill with the same paid/other derivation as step A.4
   (paid if it appears in a work-history job's bullets or title, with `years`
   and `lastUsed` computed from `workHistory`; other if it appears only outside
   work history).
   - **Legacy shape.** If `node scripts/applicant.js show` reports the legacy
     `skills` problem (a flat `skills` array or an `experienceYears` key),
     re-derive `skills: { paid, other }` from `resume.md` and `workHistory` as
     in A.4, delete `experienceYears`, and ask the applicant when the paid/other
     split is unclear.
   - Edit an existing `profile.js` only when the user explicitly asks. Reporting
     the problem does not authorize changing the file.
4. Upload the new resume to their profile on each job board too.

## D. Google Maps key (new operator or applicant with their own key)

1. In Google Cloud Console, create or choose a project and enable the
   **Routes API**.
2. Under Credentials, create an API key. Restrict it to the Routes API (API
   restrictions) and set a quota or budget alert.
3. Put it in the repo-root `.env` as `GOOGLE_MAPS_API_KEY=...` (copy `.env.example`).
   For one applicant's own key, use `applicants/<id>/.env`, which wins over the root.
4. Switch the applicant's commute filter on with the mode from the interview
   (A.5): `node scripts/setup_profile.js set commute.mode TRANSIT` (or `DRIVE`,
   `BICYCLE`, `WALK`).

Each job checked is one Routes request. A shortlist run is typically tens to a
few hundred.
