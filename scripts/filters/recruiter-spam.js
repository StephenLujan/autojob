/**
 * Recruiter-spam screening filter: talent-pool / résumé-collection postings
 * with no specific role. Returns a Verdict { verdict, evidence }.
 * 'flagged' only for a denylisted employer or strong mill wording; talent-pool
 * wording alone is 'unverified'. Reads nothing but its classify input
 * (never profile.search.avoid or employment); avoided employers stay in
 * profile.search.avoid. The data file is read on the first classify call.
 */
const GigData = require('../lib/gig-data');

const ID = 'recruiter-spam';

// Spam wording (gig wording in the ladder; not in the data file's mill list).
const GIG_WORDING = [
  GigData.compilePhrase('talent pool', ID),
  GigData.compilePhrase('future openings?', ID),
  GigData.compilePhrase('general (resume|application)s? (collection|submission)', ID),
  GigData.compilePhrase('no specific (role|position)( yet| at this time)?', ID),
];

module.exports = {
  id: ID,
  name: 'Recruiter-spam screen',
  description: 'Flags talent-pool and résumé-collection postings that have no specific role.',
  // What a session does with each verdict (printed by screen_jobs.js; maintainers: filter-recruiter-spam.md).
  hints: {
    flagged: 'A denylisted employer or strong mill wording with no clear pay (see the quote). --skip drops it only when it was flagged on card or feed text; a flag on saved page text stays new: check the quote, and skip the job only if the quote holds: jobs.js set <jobId> skipped --note "recruiter-spam: <quote>".',
    unverified: 'Talent-pool or resume-collection wording, mill wording next to a stated rate, or card-only text: read the posting. Keep it if it names a real role (title, duties, location); skip it if it only collects resumes.',
  },
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'recruiter-spam-wording'),
};
