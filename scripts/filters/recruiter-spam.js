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
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'recruiter-spam-wording'),
};
