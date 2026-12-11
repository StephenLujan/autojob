/**
 * AI-training gig screening filter: flags AI-training / data-annotation
 * contractor mills. Salaried ML engineering roles match nothing.
 * Denylist and strong mill phrases live in data/gig-companies.json (read on
 * first classify, not at require time). Only `options` (allowCompanies,
 * denyCompanies) is consulted; the profile is never read.
 *
 * Returns a Verdict { verdict: 'clear'|'flagged'|'unverified', evidence }.
 */
const GigData = require('../lib/gig-data');

const ID = 'ai-training-gig';

// Gig wording: AI training / annotation / evaluation work paid per task, project or item.
// compilePhrase only builds RegExps, so this does not read the data file.
const GIG_WORDING = [
  GigData.compilePhrase(
    '(ai training|data annotation|model evaluation|prompt writing)[\\s\\S]{0,60}per (task|project|item)', ID),
];

module.exports = {
  id: ID,
  name: 'AI-training gig screen',
  description: 'Flags AI-training/data-annotation contractor mills; leaves real ML engineering roles alone.',
  // What a session does with each verdict (printed by screen_jobs.js; maintainers: filter-ai-training-gig.md).
  hints: {
    flagged: 'A denylisted employer or strong mill wording with no clear pay (see the quote). --skip drops it only when it was flagged on card or feed text; a flag on saved page text stays new: check the quote, and skip the job only if the quote holds: jobs.js set <jobId> skipped --note "ai-training-gig: <quote>".',
    unverified: 'Per-task AI work, mill wording next to a stated rate, or card-only text: read the posting. Keep a real company with a named role and a stated rate, if it is work the applicant wants; otherwise jobs.js set <jobId> skipped.',
  },
  optionKeys: ['allowCompanies', 'denyCompanies'],
  classify: input => GigData.decide(ID, input, GIG_WORDING, 'ai-training-gig-wording'),
};
