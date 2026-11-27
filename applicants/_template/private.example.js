/**
 * SENSITIVE identity fragments that a few portals (often government job sites)
 * demand at account creation. Fill in ONLY what a portal has actually asked
 * for, and only with the applicant's agreement.
 *
 * Never put a full SSN or any password here (passwords go in .env).
 * Never echo these values into chat, logs, profile.js, or notes.md.
 */
module.exports = {
  dateOfBirth: null,        // 'YYYY-MM-DD'
  ssnLast4: null,           // last 4 digits only
  lastNameAtBirth: null,
  // EEO / self-identification answers, used ONLY when profile.policies.eeo is
  // 'answer'. Read only by `pw.js fillKnown`; the agent never reads this file.
  // Fill in only what the applicant chooses to disclose; leave the rest null.
  eeoAnswers: { gender: null, race: null, hispanicLatino: null, veteran: null, disability: null },
  // Portal accounts created for this applicant (user IDs only):
  accounts: {
    // jobapsMaryland: { userId: '' },
  },
};
