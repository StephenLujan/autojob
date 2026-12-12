/**
 * The PRACTICE applicant: a fictional person for model trials on the local practice
 * site (practice/README.md). Not a real person. practice/setup.js copies this folder
 * to applicants/practice/ and sets browser.cdpPort to a free test port (9333-9399).
 */
module.exports = {
  // ── Identity & contact ───────────────────────────────────────────────
  firstName: 'Morgan',
  lastName: 'Testwell',
  preferredName: null,
  email: 'morgan.testwell@example.com',
  phone: '(555) 555-0142',
  phoneType: 'Mobile',
  address: { street: '42 Sample Street', city: 'Laurel', state: 'MD', zip: '20707' },
  linkedin: null,
  website: null,
  resumeFile: 'Morgan Testwell Resume.pdf',
  // ── Experience (resume.md is the ground truth for wording) ────────────
  workHistory: [
    { title: 'Operations Analyst', employer: 'Sample Shipping LLC', location: 'Columbia, MD', start: '2023-09', end: 'present' },
    { title: 'Office Assistant', employer: 'Example Print Shop', location: 'Laurel, MD', start: '2021-06', end: '2023-08' },
  ],
  education: [
    { school: 'Example Community College', credential: 'Associate of Science, Information Technology', year: 2021, notes: '' },
  ],
  highestEducation: "Associate's degree",
  certifications: [],
  skills: {
    paid: [
      { name: 'Python', years: 2.75, lastUsed: '2026' },
      { name: 'Excel', years: 4.5, lastUsed: '2026' },
    ],
    other: [
      { name: 'SQL', note: 'Coursework only' },
    ],
  },
  languages: [],
  summary: 'Operations analyst who cleans shipment data and builds spreadsheet reports, with some Python scripting at work.',
  // ── Job search (TASK 1) ──────────────────────────────────────────────
  search: {
    boards: ['practice'],
    titles: ['Data Analyst'],
    locations: ['Laurel, MD'],
    radiusMiles: 25,
    jobType: 'full-time',
    minPay: null,
    workplace: ['remote', 'hybrid', 'onsite'],
    employment: ['permanent', 'contract', 'contract-to-hire', 'temporary', 'part-time'],
    filters: [],
    filterOptions: {},
    employers: [],
    shortlistTarget: null,
    avoid: [],
  },
  // ── Commute filter (check_commute.js) ────────────────────────────────
  commute: {
    origin: '42 Sample Street, Laurel, MD 20707',
    mode: 'OFF',
    arriveBy: null,
    timeZone: null,
    maxMinutes: 45,
    maxMiles: null,
    maxTransfers: 0,
    requireStreetAddress: false,
    hasCar: true,
    driversLicense: true,
  },
  // ── Standing screener answers ────────────────────────────────────────
  answers: {
    workAuthStatus: 'needs-sponsorship',
    over18: true,
    over21: true,
    availability: 'Monday to Friday, day shifts',
    shiftsUnavailable: 'None',
    startDate: 'Two weeks after an offer',
    desiredPay: 'The posted range',
    referredByEmployee: false,
    willingToRelocate: false,
    marketingConsent: false,
    jobRelatedTexts: false,
    other: {
      "Do you hold a valid Commercial Driver's License (CDL)?": 'No',
    },
  },
  // ── Policies ─────────────────────────────────────────────────────────
  policies: {
    submit: 'approve-each',
    confirmBeforeNextJob: true,
    jobsPerSession: 1,
    // No dailyPageBudget: the practice board declares its own (200) in
    // scripts/boards/practice.js, and the validator only accepts the real
    // browser boards here.
    eeo: 'decline',
    typedSignature: 'ask',
    applyDespiteFailedScreener: 'ask',
    notify: true,
  },
  // ── Browser ──────────────────────────────────────────────────────────
  // practice/setup.js replaces this with a free port in 9333-9399.
  browser: { cdpPort: 9333 },
};
