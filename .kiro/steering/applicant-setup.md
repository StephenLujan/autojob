---
inclusion: auto
name: Setup (new machine, new applicant, Chrome profile, keys)
description: First-time computer setup, a new applicant from a resume, the setup interview, Chrome profiles and the Maps key. Load for any setup or new-person task.
---
# Setup

This is a helper-operated tool: the applicant handles CAPTCHAs, 2FA and email
links, and approves each Submit. Say so when you set someone up.

Do every step yourself; the people using this are usually not developers. Before
each step, say in one or two plain sentences what you're doing and why. Never
ask them to type commands. Get their OK before installing any program.

## 0. First-time machine setup

1. **Node.js 22 or newer** (npm comes with it). Check `node --version`.
   - Linux: use the distro's package manager (`sudo dnf install nodejs`); inside
     a distrobox or toolbox container, install it in the container.
   - Windows: `winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements`
     (the user clicks Yes on the permission prompt). No `winget`:
     `Start-Process "https://nodejs.org/en/download"` and walk them through the
     .msi with default options.
   - **Refresh PATH** afterwards — the open terminal won't see the new install:
     `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`,
     then check `node --version` again. Each shell call starts clean, so repeat
     it, or use the full path `& "C:\Program Files\nodejs\node.exe"`. When `npm`
     is not found, run the tests with `node --test test/`.
2. **Project packages:** `npm install` in the repo root (`npm.cmd` on Windows,
   because PowerShell often blocks plain `npm`; don't change the execution
   policy). Tell the user it downloads libraries into this folder's
   `node_modules`, nothing system-wide, and takes a minute or two. Warnings are
   normal; only `npm error` lines mean it failed.
3. **Google Chrome.** Check it's installed (on Windows:
   `Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"`, and the
   same under `${env:ProgramFiles(x86)}` and `$env:LOCALAPPDATA`). If not:
   `winget install --id Google.Chrome -e --accept-source-agreements --accept-package-agreements`.
4. **Secrets file.** If `.env` is missing, copy `.env.example` to `.env`. The
   Google Maps key comes from whoever runs this setup and may be a helper's key;
   open the file for them to paste it in. Without a key everything works except
   the commute filter (section D).
5. **Check:** `node scripts/applicant.js list` prints `"ok": true`. Tell the user
   the computer is ready, then continue with section A.

## A. New applicant from a resume

1. **Create the folder.** Pick an id like `jane-doe` (lowercase, hyphens) and run
   `node scripts/applicant.js new <id>`. This copies `applicants/_template/`,
   picks an unused Chrome port (from 9300 up), makes the applicant active, and
   limits the folder to the owner (700, and 600 on `.env` and `private.js`).
   On Windows file modes don't protect folders: the output's `permissionsNote`
   has an `icacls` command that removes inherited access and grants only that
   person's account. Explain it and run it with their OK. (Untested.)
2. **Get the resume.** Ask the user for the file and copy it into
   `applicants/<id>/`. Employers see the filename, so prefer "Firstname Lastname
   Resume.pdf"; a Word file must be exported to PDF first. Set `resumeFile` in
   `profile.js`.
3. **Extract and structure the text.** `node scripts/extract_resume.js` writes
   `resume_raw.txt` (never edit it) and `resume.md` (the same text, cleaned up).
   A warning about very little text means a scanned image: ask for a text-based
   PDF. Then read `resume.md` in full and fix its LAYOUT ONLY, never the wording:
   - Rejoin lines the cleanup missed: a line continuing the bullet or sentence
     above it, and split words such as "ef fi cient".
   - Turn existing lines into headings: the name `#`, each section title the
     resume prints `##`, each job's employer line `###`, a client or project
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

   Then `node scripts/extract_resume.js --check` must print `"ok": true`.
   Otherwise it lists every word added (`line` in `resume.md`) or missing (`line`
   in `resume_raw.txt`); fix them and run it again. The check ignores line order,
   so make sure each job's bullets are the ones listed under it in
   `resume_raw.txt`.
4. **Draft `profile.js` from the resume** with `node scripts/setup_profile.js`.
   It edits one value at a time, keeps the file's comments, and refuses (writing
   nothing) any change that adds a problem `applicant.js show` would report.
   **Never edit `profile.js` by hand during setup.**
   - `node scripts/setup_profile.js next` names the next open question (a value
     that is `'TODO'`, `null` or empty), its format, and the command to use.
     Fill it, or `skip <path>` to leave it. Work through `next` until it says
     every question is answered or skipped.
   - `set <path> <value>` writes one value, JSON (`true`, `40`,
     `["Cashier"]`, `{"onsite": 40, "hybrid": 60}`) or plain text. Fill identity
     and contact, `education`, `highestEducation`, `certifications`, and a 2–4
     sentence `summary` paraphrased from the resume. Do not compute
     `experienceYears`; skills go in the `skills` block below.
   - **Work history:** one `add-job` per job, e.g.
     `node scripts/setup_profile.js add-job '{"title":"Shift Leader","employer":"Example Co","location":"City, ST","start":"2020-07","end":"2024-07"}'`.
     Dates are `YYYY-MM`, or `YYYY` when the resume shows years only; `end` may
     be `present`. It keeps the list most recent first and prints each job's
     index (0 = most recent).
   - **Windows PowerShell 5.1** drops the double quotes inside JSON arguments:
     pass the JSON through a small node script using `child_process.spawnSync`
     with the arguments as an array.
   - **Classify each skill in `resume.md`.** A skill is *paid* (`skills.paid`) if
     it appears in a work-history job's bullets or title; it is *other*
     (`skills.other`) if it appears only outside work history (projects, hobbies,
     education, a skills list).
   - **Paid skills:** `node scripts/setup_profile.js skill-years "<skill>" <indexes of the jobs that used it, e.g. 0,2>`.
     It counts overlapping jobs once, counts `present` as this month and counts
     whole months; years round down, and a year-only start or end is counted so
     years are never overstated. It prints the arithmetic to show the applicant.
     Add `--write` to save `years` and `lastUsed` in `skills.paid`.
   - **Other skills:** `node scripts/setup_profile.js add-other-skill "<name>" ["<short note>"]`.
     Ask for hobby, self-taught and personal-project skills in the interview.
   - **Unclear cases:** when you can't tell whether a skill was used in a paid
     job, or which jobs used it, set the uncertain field to `null` and ask in the
     grouped interview message of step 5.

   Draft `search.titles` from their history, as suggestions to confirm.
5. **Interview the applicant.** First tell them, in plain words, what happens to
   their data: this chat holds a copy of them. Their resume, address, form
   answers and the job pages go to whoever hosts the AI model, and commute start
   and end points go to Google. Treat the chat history as personal data, and use
   ONE CHAT PER APPLICANT (never two applicants in one chat).

   Then ask the open questions in one compact, grouped message in plain language.
   `node scripts/setup_profile.js next` prints the next open question with its
   exact wording, format and command: work `next` until it says everything is
   answered or skipped, and record each answer with the command it names. A
   question they skip (`skip <path>`) stays `null`, and a later session asks
   again when a form needs it.

   The questions cover: contact details and preferred name; getting to work
   (home address, mode, arrival time, longest acceptable trip — possibly
   different for onsite and hybrid — transfers, car and licence); work
   eligibility (`answers.workAuthStatus`, age 18 / 21); languages; schedule and
   earliest start; desired pay; consent to texts about their own applications;
   target roles and areas and anything to avoid; which job boards and whether
   they have accounts there; workplace and employment types; screening filters
   (list `scripts/filters/`); batch sizes; and policies (submit, EEO, typed
   signature, "Apply anyway").

   Judgment rules the script can't apply:
   - **Never record a certificate, licence or level the applicant doesn't hold.**
     A self-assessed language level is `basic`, `conversational` or `fluent`; a
     certificate needs its real name and level.
   - Leave `commute.mode` `OFF` (the template's default) until the Maps key of
     section D, but record the rest of the `commute` block now.
   - Recommend `policies.submit: 'approve-each'` (the default). `autonomous` is
     only for the person who maintains this tool.
   - EEO answers they choose to give go in with
     `node scripts/setup_profile.js set-private eeoAnswers.<gender|race|hispanicLatino|veteran|disability> "<answer>"`.
     It prints only the key, and you never read `private.js`.
   - Don't ask for SSN, date of birth or anything similar: `private.js` is
     filled only when a portal requires it and the applicant agrees.
   - A board with its own login (e.g. MWEJobs) needs those credentials in the
     applicant `.env`, under the names its board doc gives.
   - Close the gaps from step 4: every `null` in `skills.paid` the resume dates
     don't settle, and any paid-versus-other call you were unsure of.
6. **Write it down.** Answers go in `profile.js` through `setup_profile.js`; a
   recurring question goes in `answers.other`, worded as the question:
   `set "answers.other.Have you worked for this company before?" No`. Put
   experience facts and standing decisions in `notes.md` (e.g. "Barista: about 3
   months. Answer '1+ year barista?' with No.").
7. **Read it back.** Show the applicant a short summary: name, contact, work
   history with dates, commute rule, schedule, pay and policies. Get a "looks
   right" before the first application.
8. **Secrets** go in `applicants/<id>/.env` (copied from the template). You write
   the variable NAMES and ask the applicant to type the values themselves; you
   never read the file back, and never open it with any tool.
   - `ATS_USERNAME` (usually their email) and `ATS_PASSWORD`. This must be a NEW
     password used only for job-site accounts (Workday, iCIMS and others make one
     account per employer). It must NEVER be their email password.
   - Tell them to wrap any value containing `#` in single quotes (`KEY='pa#ss'`).
     Unquoted, everything after the `#` is a comment and the password silently
     breaks. `applicant.js show` warns about this.
   - The Maps key comes from the repo-root `.env`. Set `GOOGLE_MAPS_API_KEY` here
     only if this applicant brings their own.
9. **Chrome profile:** do section B. Do the sign-in and run
   `node scripts/start.js` now, before the first search, so a problem such as a
   failed identity check shows up early.
10. `node scripts/applicant.js show` should report `ok: true`. The
    `unknownAskWhenNeeded` list is fine to leave.

## B. Create or recreate the applicant's Chrome profile

Each applicant gets their own user-data dir (`applicants/<id>/chrome-profile`):
Chrome ignores `--remote-debugging-port` on the everyday default profile, and
Google blocks sign-in in browsers automation launched. So Kiro never automates
the login — the applicant signs in by hand in that window and Kiro attaches over
CDP — and a profile copied from another machine or user doesn't work.

**Create:**
1. `node scripts/launch_chrome.js` opens Chrome at the first board's account
   page. Set `CHROME_PATH` if Chrome is installed somewhere unusual.
2. For each board in `search.boards`, run `pw.js session <board>`. The applicant
   signs in in that window and handles any 2FA; the board's doc says how sign-in
   works there. Never type or store their Google or email password.
3. On each board, check their profile: the current resume is uploaded and the
   contact info is right (board apply forms pull from it).
4. Don't sign the applicant in to their email in this window: it would put their
   inbox in reach of the scripts and of instructions hidden in emails. They open
   verification links on their own phone or browser.
5. Verify as in `job-hunting.md` → "Bring up the browser", including the
   right-person check.

**Recreate** (broken profile, wrong account, or handing over to someone new):
close every window of that Chrome profile (`launch_chrome.js` reporting
`alreadyRunning` means it's still open), then with the user's OK delete
`applicants/<id>/chrome-profile` — this signs them out of everything in it — and
do **Create** again.

**Ports:** each applicant has a unique `browser.cdpPort`. If `launch_chrome.js`
reports `alreadyRunning` but the window belongs to someone else, close it or give
this applicant a different port.

**Privacy:** `chrome-profile/` holds the applicant's live logins. When you stop
helping someone, delete their whole `applicants/<id>/` folder (ask first).

**Keeping and deleting files.** For a job never applied to, the posting text,
answers log, fill plans and screenshots may be deleted with the applicant's OK;
applied jobs keep everything while the applicant may need proof (work-search
records). `node scripts/applicant.js cleanup` lists what the rules allow and
deletes nothing; `cleanup --apply`, with the applicant's OK, deletes exactly
those files. It never touches `jobs.json`, `apply_log.json`, `profile.js`,
`.env`, `private.js` or `chrome-profile/`.

## C. Update an existing applicant from a new resume

1. Copy the new PDF into their folder and set `resumeFile`.
2. `node scripts/extract_resume.js` keeps the old `resume.md` as
   `resume.prev.md`. Structure the new one as in A.3 and run
   `extract_resume.js --check` until it prints `"ok": true`.
3. Compare the new `resume.md` with `resume.prev.md`, `profile.js` (work history,
   dates, education, skills, certifications) and `notes.md`. List the differences
   for the applicant and update only after they confirm. Classify any new or
   changed skill with the same paid/other derivation as A.4.
   - **Edit an existing `profile.js` only when the user explicitly asks.**
     Reporting a problem does not authorize changing the file.
   - The legacy `skills` problem from `applicant.js show` (a flat `skills` array
     or an `experienceYears` key): re-derive `skills: { paid, other }` as in A.4
     and delete `experienceYears`, asking where the split is unclear.
4. Upload the new resume to their profile on each job board too.

## D. Google Maps key (new operator, or an applicant with their own key)

1. In Google Cloud Console, create or choose a project and enable the
   **Routes API**.
2. Under Credentials, create an API key, restrict it to the Routes API, and set a
   quota or budget alert.
3. Put it in the repo-root `.env` as `GOOGLE_MAPS_API_KEY=...`. For one
   applicant's own key, use `applicants/<id>/.env`, which wins over the root.
4. Switch the commute filter on with the mode from the interview (A.5):
   `node scripts/setup_profile.js set commute.mode TRANSIT` (or `DRIVE`,
   `BICYCLE`, `WALK`).

Each job checked is one Routes request; a shortlist run is typically tens to a
few hundred.
