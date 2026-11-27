/**
 * Screening filter: gig-marketplace. Flags freelance/gig marketplace postings
 * (bidding on projects, claiming tasks, signing up as an independent provider).
 * Contract, temporary and part-time are NOT gig wording here; those stay under
 * profile.search.employment, which this filter never reads.
 * Doc: .kiro/steering/filter-gig-marketplace.md
 */
const GigData = require('../lib/gig-data');

const ID = 'gig-marketplace';

// Gig wording. Plain spaces in these sources become separator patterns via
// compilePhrase; none of the sources contain employment-type words.
const GIG_WORDING = [
  'bid(?:ding)? on (?:projects|tasks|jobs)',
  'claim (?:available )?tasks',
  'sign up as an? (?:independent )?(?:provider|contractor|freelancer)',
  'freelance marketplace',
].map(src => GigData.compilePhrase(src, ID));

module.exports = {
  id: ID,
  name: 'Gig marketplace',
  description: 'Freelance/gig marketplace postings: bidding on projects, claiming tasks, signing up as an independent provider.',
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'gig-marketplace-wording'),
};
