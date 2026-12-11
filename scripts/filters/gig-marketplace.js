/**
 * Screening filter: gig-marketplace. Flags freelance/gig marketplace postings
 * (bidding on projects, claiming tasks, signing up as an independent provider).
 * Contract, temporary and part-time are NOT gig wording here; those stay under
 * profile.search.employment, which this filter never reads.
 * Maintainer doc: .kiro/steering/filter-gig-marketplace.md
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
  // What a session does with each verdict (printed by screen_jobs.js; maintainers: filter-gig-marketplace.md).
  hints: {
    flagged: 'A denylisted employer or strong mill wording with no clear pay (see the quote). --skip drops it only when it was flagged on card or feed text; a flag on saved page text stays new: check the quote, and skip the job only if the quote holds: jobs.js set <jobId> skipped --note "gig-marketplace: <quote>".',
    unverified: 'Gig wording (bidding, claiming tasks, signing up as a provider), mill wording next to a stated rate, or card-only text: read the posting. Keep a real company hiring for a defined role; skip a marketplace that only collects sign-ups.',
  },
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'gig-marketplace-wording'),
};
