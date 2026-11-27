/**
 * Applicant profile: the machine-readable source of truth for filling
 * applications. Together with resume.md (experience wording) and
 * notes.md (applicant-specific decisions), it is the ONLY place the agent may
 * take answers from.
 *
 * Conventions
 *   'TODO'  = not filled in yet. `node scripts/applicant.js show` lists these.
 *   null    = unknown. The agent must ASK the applicant when a form needs it,
 *             never guess. Once answered, write the answer here.
 *
 * This file lives in applicants/<id>/, which is gitignored. Never commit it.
 */
module.exports = {
  // ── Identity & contact ───────────────────────────────────────────────
  firstName: 'TODO',
  lastName: 'TODO',
  preferredName: null,          // only if they go by something else
  email: 'TODO',
  phone: 'TODO',                // e.g. '(555) 555-0100'
  phoneType: 'Mobile',
  address: { street: 'TODO', city: 'TODO', state: 'TODO', zip: 'TODO' },
  linkedin: null,
  website: null,

  // Resume file in this folder. Employers see this filename, so a name like
  // "Firstname Lastname Resume.pdf" looks better than "resume (3).pdf".
  resumeFile: 'TODO.pdf',

  // ── Experience (resume.md is the ground truth for wording) ────────────
  workHistory: [
    // Most recent first. end: 'YYYY-MM' or 'present'.
    // { title: 'Shift Leader', employer: 'Example Co', location: 'City, ST', start: '2020-07', end: '2024-07' },
  ],
  education: [
    // { school: 'Example High School', credential: 'High School Diploma', year: 2018, notes: '' },
  ],
  // Highest completed credential. Degree screeners are answered from this.
  // Never claim more than this, even if a dropdown has no matching option.
  highestEducation: 'TODO',
  certifications: [],           // e.g. ['ServSafe Food Handler (exp. 2027-05)']
  // Skills are split by how they were used. `paid` skills were used in paid work and
  // carry years: "How many years of X experience?" screeners are answered from them
  // (the literal number, even 0). `other` skills come from school, volunteering or
  // personal projects and are never counted as years of experience.
  skills: {
    paid: [
      // { name: 'Customer service', years: 6, lastUsed: '2024' },
    ],
    other: [
      // { name: 'Spreadsheets', note: 'Coursework and personal budgeting' },
    ],
  },
  // Spoken/written languages. A `certified` entry has a `certificate` and a `level`;
  // a `self-assessed` entry has a `level` (basic | conversational | fluent) and NO
  // `certificate` key.
  languages: [
    // { language: 'Spanish', type: 'certified', certificate: 'DELE', level: 'B2' },
    // { language: 'French', type: 'self-assessed', level: 'conversational' },
  ],
  summary: '',                  // 2–4 sentences, paraphrased from the resume only

  // ── Job search (TASK 1) ──────────────────────────────────────────────
  search: {
    boards: ['indeed'],         // job boards to search: ids from scripts/boards/ (applicant.js show lists them)
    titles: [],                 // search queries, e.g. ['Cashier', 'Customer Service']
    locations: [],              // e.g. ['Baltimore, MD']
    radiusMiles: 25,
    jobType: 'any',             // full-time | part-time | any
    minPay: null,               // e.g. '$16/hr'; null = no filter
    workplace: ['remote', 'hybrid', 'onsite'],   // which workplace types they'll take
    // `employment` and `avoid` stay the authority for employment types and avoided
    // employers. The screening filters below never read or override them.
    employment: ['permanent', 'contract', 'contract-to-hire', 'temporary', 'part-time'],  // employment types they'll take
    // Opt-in screening filters from scripts/filters/. Available ids:
    //   'ai-training-gig'  - AI training / data annotation gig postings paid per task
    //   'gig-marketplace'  - postings that are really a gig or freelance marketplace sign-up
    //   'recruiter-spam'   - talent-pool / future-openings postings with no specific role
    //   'clearance'        - security clearance requirements
    // e.g. ['ai-training-gig', 'gig-marketplace', 'recruiter-spam', 'clearance']
    filters: [],
    // Per-filter company lists, keyed by filter id. Only the gig filters
    // (ai-training-gig, gig-marketplace, recruiter-spam) take these keys.
    // allowCompanies wins over denyCompanies and the built-in denylist.
    filterOptions: {
      // 'ai-training-gig': {
      //   allowCompanies: ['Example Employer Inc'],  // never denylisted for this filter
      //   denyCompanies: ['Example Gig Co'],         // always flagged for this filter
      // },
    },
    // Employer ATS feeds: search specific employers' own career-site feeds.
    // Leave empty to skip. Each entry:
    //   type:        the ATS feed type: 'greenhouse' | 'lever' | 'ashby'
    //   slug:        the employer's id in that ATS
    //   company:     display name for the postings
    //   location:    REPLACES the feed's location text for every posting of this employer
    //   allInMarket: true = every posting is treated as in the applicant's market
    // An entry may instead be { ref: '<catalogue name>' } to use a verified employer from the
    // shared employer catalogue; add location and/or allInMarket to the ref to override it.
    employers: [
      // { type: 'greenhouse', slug: 'example', company: 'Example Co', location: 'Baltimore, MD', allInMarket: true },
      // { ref: 'example-employer' },
    ],
    shortlistTarget: null,      // stop a shortlist run at this many keepers (e.g. 8); null = as many as qualify
    avoid: [],                  // roles/industries/employers they don't want
  },

  // ── Commute filter (check_commute.js) ────────────────────────────────
  commute: {
    origin: 'TODO',             // full street address the commute starts from
    // OFF = no commute filter. Set TRANSIT, DRIVE, BICYCLE or WALK once a Google Maps
    // key is set up (applicant-setup.md section D).
    mode: 'OFF',                // TRANSIT | DRIVE | BICYCLE | WALK | OFF (no filter)
    arriveBy: null,             // e.g. '09:00' = judge the trip arriving by 9 AM on a typical weekday
                                // (rush-hour traffic for DRIVE); null = leave now
    timeZone: null,             // e.g. 'America/New_York' (null = this computer's time zone)
    maxMinutes: 45,             // number, null (no limit), or per workplace type: { onsite: 40, hybrid: 60 }
    maxMiles: null,             // route distance limit, e.g. 25; null = no distance limit
    maxTransfers: 0,            // TRANSIT only. 0 = a single vehicle, no switching
    // true = every job without a street address is excluded from the commute
    // check, for every board. false (default) = such jobs are not excluded for that reason.
    requireStreetAddress: false,
    hasCar: null,               // matters for "reliable transportation" screeners and mobile jobs
    driversLicense: null,
  },

  // ── Standing screener answers ────────────────────────────────────────
  answers: {
    // Work authorization status (the one field for this; pw.js fillKnown reads it):
    //   'authorized'              authorized now, no sponsorship now or later
    //   'needs-sponsorship'       authorized now, sponsorship needed in the future
    //   'eligible-not-authorized' not authorized now; an employer must sponsor or petition
    //   null                      ask the applicant
    // (An older profile may still carry answers.workAuthorized / answers.requiresSponsorship;
    //  applicant.js show flags them if they disagree with this status.)
    workAuthStatus: null,
    over18: null,
    over21: null,               // bartending/alcohol roles
    availability: null,         // e.g. 'Any day, any shift, including holidays and weekends'
    shiftsUnavailable: null,    // e.g. 'No Sundays before noon'; null = ask
    startDate: 'Immediately',
    desiredPay: null,           // e.g. "The posted range; if none, about $17/hr"
    referredByEmployee: false,  // per job: answer No unless the applicant says otherwise
    willingToRelocate: false,
    marketingConsent: false,    // marketing, "contact me about other jobs", data sharing with third parties: default No
    jobRelatedTexts: null,      // texts about THIS application / the recruiting process: true | false | null (ask)
    // Recurring questions the applicant has answered once go here, worded as
    // the question, e.g. 'Have you worked for this company before?': 'No'.
    // (Employer-specific questions still need a per-job check.)
    other: {},
  },

  // ── Policies: how the agent behaves for THIS applicant ───────────────
  policies: {
    // approve-each: stop at every final Submit and show the applicant.
    // autonomous:   the agent may click Submit once every field is sourced.
    submit: 'approve-each',
    confirmBeforeNextJob: true,
    // Stop after this many applications per session (keeps long sessions from
    // running out of context); null = no limit. 1 = one application per chat;
    // resuming is free (the applying:* statuses say where to pick up).
    jobsPerSession: 1,
    // Page loads per job board per day (search pages, job pages, address lookups).
    // Scripts refuse more once it's used up; it resets at midnight. Boards not
    // listed use their own default (150).
    dailyPageBudget: { indeed: 150, mwejobs: 300 },
    // decline: choose "decline to self-identify" on EEO questions.
    // answer:  pw.js fillKnown reads the EEO answers from private.js (eeoAnswers);
    //          the agent never reads that file.
    eeo: 'decline',
    // type-full-name: type "<firstName> <lastName>" into e-signature fields.
    // ask:            stop and let the applicant sign.
    typedSignature: 'ask',
    // A board's "you may not meet the requirements, apply anyway?" screen after a
    // truthful knockout answer (e.g. Indeed's Qualification check):
    // ask | yes | no
    applyDespiteFailedScreener: 'ask',
    // true: a sound and a desktop notification when the agent stops for the
    // applicant (CAPTCHA, anti-bot check, sign-in, a question only they can answer).
    notify: true,
  },

  // ── Browser ──────────────────────────────────────────────────────────
  // Each applicant needs a DIFFERENT port so two people's Chrome logins can
  // never be confused. `applicant.js new` picks a free one.
  browser: { cdpPort: 9300 },
};
